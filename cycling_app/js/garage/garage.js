// ガレージ画面: パーツの組み立て・フィッティング・空力・「いまのバイク」と「NEW」の比較。

(() => {
  const el = document.getElementById("garage");
  const has3D = !!window.THREE;

  let tab = "parts";
  let selected = null; // 編集中の部位
  let suggestion = null; // 自動調整の提案
  let libForm = null; // マイパーツの入力フォーム(編集中の内容)
  let importRev = null; // 読み込んだパーツ表の確認中の内容 { rows, totals, status }
  let pasteOpen = false;
  const photoUrls = {}; // 写真ID → 表示用URL
  let mode = "mechanic"; // mechanic(整備: スタンドに載せる) / ride(乗車: ライダーを乗せる)
  let exploded = false;
  let pedaling = true;
  let flow = false;
  let viewIdx = 0;
  const VIEWS = [
    { id: "side", label: "横" },
    { id: "iso", label: "斜め" },
    { id: "front", label: "正面" },
    { id: "top", label: "上" },
  ];

  // ---------- データ ----------
  function newBuild(name, body) {
    const inseam = body.inseam || 0.47 * body.height;
    return {
      name,
      color: "#0a3d91",
      geo: Object.assign({}, Fit.DEFAULT_GEO),
      pos: Object.assign({}, Fit.DEFAULT_POS, { saddleHeight: Math.round(0.883 * inseam * 200) / 200 }),
      parts: Parts.defaultParts(),
    };
  }

  function loadGarage() {
    const prof = Store.profile;
    let g = Store.garage;
    if (!g) {
      const body = Object.assign({}, Fit.DEFAULT_BODY, { height: (prof.heightCm || 172) / 100, weight: prof.weightKg || 65 });
      g = { body, goal: "balance", active: "current", builds: {} };
      g.builds.current = newBuild("いまのバイク", body);
      g.builds.next = newBuild("NEW", body);
      g.builds.next.parts.wheels = JSON.parse(JSON.stringify(Parts.PRESETS.wheels[3]));
    }
    if (!g.library) g.library = []; // マイパーツ(自分のパーツのデータベース)
    if (!g.shops) g.shops = JSON.parse(JSON.stringify(Shops.DEFAULTS)); // 近くのメンテナンス店
    // 身長・体重は走行計算の設定と共通
    g.body.height = (prof.heightCm || g.body.height * 100) / 100;
    g.body.weight = prof.weightKg || g.body.weight;
    return g;
  }

  let G = loadGarage();

  // ---------- チャットで決めたおすすめ構成 ----------
  // おすすめの相談はチャットで行い、決まった構成をここに書く。新しい版(id)のときだけ、一度 NEW に組み込む(前の NEW は戻せる)
  const CHAT_REC = {
    id: "2026-11-18",
    title: "チャットのおすすめ",
    // 予算上限なし・クランクは純正(四角軸)・タイヤは25Cのまま軽さ優先・乗った後に腰が張る
    // 2026-12-02 にタイヤを AGILEST LIGHT 25C にしたが、パンクに弱いので 12-03 に AGILEST 25C へ戻した(NEW は applyRecRevert() で戻す)。
    // AGILEST と AGXERO(パンクに強い新モデル)はどちらも好み。AGXERO は図鑑から選べる
    items: ["w-9000c24", "t-agilest25", "g-fc5700", "a-ti-qr"],
    why: {
      "w-9000c24": "いちばん軽いリムブレーキ用ホイール(−約450g)。カーボン補強のリムで、レーシングゼロより振動が少なく、乗った後の腰の張りにもやさしい。ブレーキ面はアルミなのでミニVでも安心",
      "t-agilest25": "25Cのまま軽さ優先。予備タイヤの前輪を後輪とそろえる。パンクへの強さを足すなら AGXERO 25C(前後で約60g重い)",
      "g-fc5700": "純正の四角軸クランクを中空の105に。−約150gで、踏んだときのたわみも減る(取り付けはお店で)",
      "a-ti-qr": "付属の鉄のクイックリリースをチタンに。−約70gの手軽な軽量化",
    },
  };
  function applyChatRec() {
    if (!G.builds || !G.builds.current || (G.chatRec && G.chatRec.id === CHAT_REC.id)) return;
    const nx = JSON.parse(JSON.stringify(G.builds.current));
    nx.name = CHAT_REC.title;
    for (const id of CHAT_REC.items) {
      const it = Catalog.byId(id);
      if (it && !Catalog.installed(nx, it)) Catalog.apply(nx, it);
    }
    G.chatRec = { id: CHAT_REC.id, at: Date.now(), prevNext: G.builds.next || null };
    G.builds.next = nx;
    Store.setGarage(G);
  }
  applyChatRec();
  // おすすめの見直しの取り消し(一度だけ): 2026-12-02 の版で NEW のタイヤを AGILEST LIGHT 25C にしたが、パンクに弱いので外した。
  // NEW のタイヤが LIGHT なら、その前のタイヤ(G.recUpd.prev)に戻す。前のタイヤがなければ、おすすめどおり AGILEST 25C に
  // (装着済みが AGILEST 25C なら、それと同じもの)。ほかの部位や、LIGHT 以外のタイヤは触らない
  const REC_REVERT = { id: "2026-12-03", slot: "tires", to: "t-agilest25" };
  const isLight = (p) => !!p && ((p.shop && p.shop.id === "t-agilest-light25") || /AGILEST LIGHT/i.test(p.name || ""));
  function applyRecRevert() {
    const nx = G.builds && G.builds.next;
    if (!nx || !nx.parts || (G.recRevert && G.recRevert.id === REC_REVERT.id)) return;
    const p = nx.parts[REC_REVERT.slot];
    G.recRevert = { id: REC_REVERT.id, at: Date.now(), prev: p ? JSON.parse(JSON.stringify(p)) : null, done: false };
    if (isLight(p)) {
      const before = G.recUpd && G.recUpd.prev, cur = G.builds.current, it = Catalog.byId(REC_REVERT.to);
      if (before && !isLight(before)) nx.parts[REC_REVERT.slot] = JSON.parse(JSON.stringify(before));
      else if (it && cur && cur.parts && Catalog.installed(cur, it)) nx.parts[REC_REVERT.slot] = JSON.parse(JSON.stringify(cur.parts[REC_REVERT.slot]));
      else if (it) Catalog.apply(nx, it);
      G.recRevert.done = true;
    }
    Store.setGarage(G);
  }
  applyRecRevert();

  // ---------- 装着済みを、公式の重さと実測8.6kgに合わせて更新(一度だけ) ----------
  // 公式・販売店の公称値がわかるパーツはその値に。フレームとフォークは公表値がないので、実測の重さから逆算する
  const CURRENT_FIX = {
    // トキノさんに整備をお願いしたときのパーツ一覧(2026-11)。名前は一覧のまま。重さは一覧の値で、次の2点だけ直した
    //   ・カセット CS-6700: 一覧は310g → 公称 11-28 で242g(12-25 は238g)
    //   ・ワイヤー・アウター一式: 一覧になかったので足した(目安120g)
    // フレームとフォーク(一覧では推定 1,850g + 1,050g)は、実測の合計から残りを分けて出す
    id: "shop-list-2026-11-19b",
    parts: {
      wheels: { name: "軽量ホイール Mavic Aksium 前後", components: [["軽量フロントホイール Mavic Aksium", 845], ["軽量リアホイール Mavic Aksium", 995], ["クイックリリース(エスケープR3純正)", 150]] },
      // 一覧は440g。Panaracer 公式の表では AGILEST 700×25C は1本190g(DURO は220g)なので、公式の値にする。図鑑の同じタイヤとして扱う
      tires: { name: "Panaracer Agilest 25c 前後", components: [["Panaracer Agilest 25c 前後(公称190g×2)", 380]], attrs: { width: 25 }, shopId: "t-agilest25" },
      tubes: { name: "TPUチューブ 前後", components: [["TPUチューブ 前後(40g×2想定)", 80]] },
      groupset: {
        name: "105(ST-5700 / RD-5701)+ULTEGRA CS-6700+フロントシングル",
        components: [
          ["STIレバー ST-5700 左右セット", 490],
          ["リアディレイラー RD-5701", 230],
          ["スプロケット ULTEGRA CS-6700(公称)", 242],
          ["チェーン KMC 10速", 257],
          ["前後ブレーキ TEKTRO", 300],
          ["クランク(フロントシングル化後)", 780],
          ["BB 純正カートリッジ", 300],
          ["チェーンリング Pass Quest(シングル/大型)", 115],
          ["ワイヤー・アウター一式(目安)", 120],
        ],
      },
      handlebar: { name: "一体型カーボンハンドル KOCEVLO", components: [["一体型カーボンハンドル KOCEVLO", 330]] },
      stem: { name: "一体型ハンドルに含む", components: [] },
      seatpost: { name: "Tni カーボンシートポスト", components: [["Tni カーボンシートポスト", 145]] },
      saddle: { name: "RYET X6P EVA", components: [["RYET X6P EVA", 119]] },
      pedals: { name: "MicroHERO", components: [["MicroHERO", 185]] },
      bartape: { name: "バーテープ/小物", components: [["バーテープ/小物", 59]] },
      accessories: { name: "ライト前後+サイコン(量るときは外す)", components: [["ライト・サイコン(目安)", 250]] },
    },
    frameName: "Escape R3 フレーム(Sサイズ・ヘッドセット込み)",
    forkName: "Cr-moフォーク(純正)",
    frameShare: 0.64, // フレームとフォークの残りを分ける割合(フレーム側。アルミのクロスバイク用フレーム1.5kg前後・クロモリフォーク850g前後の比)
  };
  function applyCurrentFix() {
    const cur = G.builds && G.builds.current;
    if (!cur || (G.currentFix && G.currentFix.id === CURRENT_FIX.id)) return;
    if (!/escape/i.test((cur.parts.frame || {}).name || "") && !(G.currentFix && /measured/.test(G.currentFix.id))) return; // エスケープR3のときだけ
    const kg = G.measured && G.measured.kg ? G.measured.kg : 8.6;
    const prev = JSON.parse(JSON.stringify(cur));
    for (const [slot, d] of Object.entries(CURRENT_FIX.parts)) {
      const old = cur.parts[slot] || {};
      const comps = d.components.map(([name, g]) => ({ name, g }));
      cur.parts[slot] = Object.assign({}, old, { name: d.name, g: comps.reduce((a, c) => a + c.g, 0), components: comps.length > 1 ? comps : undefined, mounted: true, attrs: Object.assign({}, old.attrs || {}, d.attrs || {}) });
      delete cur.parts[slot].shop;
      delete cur.parts[slot].shopDeltas;
      delete cur.parts[slot].libId;
      // 図鑑と同じパーツなら、つなげておく(NEW で同じものを「付け替え」にしないように)
      const it = d.shopId && Catalog.byId(d.shopId);
      if (it) cur.parts[slot].shop = { id: it.id, price: it.price, used: it.used };
    }
    // 残り(実測 − ほかの部位。ライト・サイコンは量るときに外したので除く)を、フレームとフォークに分ける
    const others = Parts.SLOTS.filter((x) => x.id !== "frame" && x.id !== "fork" && x.id !== "accessories").reduce((a, x) => a + (cur.parts[x.id] && cur.parts[x.id].mounted !== false ? +cur.parts[x.id].g || 0 : 0), 0);
    const rest = Math.max(1500, Math.round(kg * 1000 - others));
    const fg = Math.round(rest * CURRENT_FIX.frameShare);
    cur.parts.frame = Object.assign({}, cur.parts.frame, { name: CURRENT_FIX.frameName, g: fg, mounted: true });
    cur.parts.fork = Object.assign({}, cur.parts.fork, { name: CURRENT_FIX.forkName, g: rest - fg, mounted: true });
    for (const k of ["frame", "fork"]) delete cur.parts[k].components, delete cur.parts[k].shop, delete cur.parts[k].libId;
    G.currentFix = { id: CURRENT_FIX.id, at: Date.now(), kg, prev, dismissed: true };
    setMeasured(kg, true);
    // チャットのおすすめ(NEW)も、新しい装着済みから組み直す
    if (G.chatRec && G.chatRec.id === CHAT_REC.id && !G.chatRec.undone) {
      const nx = JSON.parse(JSON.stringify(cur));
      nx.name = CHAT_REC.title;
      for (const id of CHAT_REC.items) {
        const it = Catalog.byId(id);
        if (it && !Catalog.installed(nx, it)) Catalog.apply(nx, it);
      }
      G.builds.next = nx;
    }
    Store.setGarage(G);
  }

  // ---------- 乗り換えプラン(中古のディスクロード)。NEW と並べて比べる ----------
  // key は G.builds の名前。重さは年式で変わる目安(SL は以前 NEW に入れていた値を使う)
  const ALT_PLANS = [
    // リムブレーキの TCR ADVANCED SL(中古): リムのパーツをそのまま、フレームだけ最上位のカーボンに
    {
      key: "rimSL",
      id: "rimSL-2026-11-19b",
      chip: "リムTCR SL",
      short: "リムTCR SL",
      fixed: true,
      title: "リムのまま乗り換え: TCR ADVANCED SL(リムブレーキ・中古)",
      frameYear: "2016〜2021年モデル(第8〜9世代のリムブレーキ版)",
      price: [190000, 250000],
      parts: {
        // メルカリの出品(2026-11)で、フレーム+フォーク+シートマストのセットが 11万円前後
        frame: ["GIANT TCR ADVANCED SL フレーム(リムブレーキ・カーボン・シートマスト一体)", 850, { aero: "round" }, 95000],
        fork: ["TCR ADVANCED SL フォーク(リムブレーキ・カーボン)", 330, null, 15000],
        // ホイールの重さ: 公表 1,386g(クイックなし)+チタンQR 約60g(付属の鉄 約130g から −70g)
        wheels: ["SHIMANO DURA-ACE WH-9000-C24-CL + チタンQR", 1446, { rimFront: 24, rimRear: 24, discRear: false }, 60000],
        // タイヤは今の AGILEST 25C のまま(前は AGILEST LIGHT にしていたが、パンクに弱いので外した。下の fixRimSLTires で直す)
        groupset: ["DURA-ACE 7900(右STI・RD・クランク)+キャリパー BR-7900+左ブレーキ専用レバー+フロントシングル", 2090, null, 45000],
        seatpost: ["シートマストのトップ(フレームセットに付属)", 60, null, 0],
        handlebar: ["ドロップハンドル(OverDrive2 のステムで付ける)", 230, null, 8000],
        stem: ["GIANT CONTACT SLR ステム(OverDrive2)", 120, null, 8000],
        cages: ["カーボンケージ1個+ボトル1本", 25, { bottles: 1 }, 3000, true],
      },
    },
    // リムブレーキのまま、さらに軽く: TREK ÉMONDA SLR(リムブレーキ版・中古)+ SRAM RED 22。ホイールは同じ C24(ブレーキ面がアルミ)。
    // 出典(2026-12 に検索で確認。ページそのものは開けず、検索に出た要約で読んだ):
    //   フレーム 640g(56cm・H1・薄い塗装)・フォーク 313g・BB90・ダイレクトマウント = Cyclingnews / road.cc / Bikerumor の発表記事(2017-06)。持ち主の実測の例は 680〜708g(Weight Weenies)
    //   シートマストキャップ 130g(135mm)= トレックの仕様表。お店の表記には 150g・163g もある
    //   RED 22: レバー左右 280g・リアディレイラー 145g・クランク GXP 609g(歯2枚つき)= BikeRadar / Cyclingnews の重さの表
    //   ダイレクトマウントのキャリパー: BR-R9110 前 150g(シマノ)。後ろ(シートステー用)は約150gと見て、前後で約300g
    //   中古の値段: ヤフオクの落札の検索結果(フレームセット 6.2万〜13.8万円・6件、RED 22 のセット 5.3万〜10.6万円)。件数が少なく、年式・状態がまじる目安
    // コンポの重さ(目安・合計 1,930g): 右シフター140+左レバー140+RD 145+クランク(歯1枚)575+BB 60+キャリパー300+11速カセット200+チェーン250+ワイヤー120
    // ハンドルとステムは今のまま(コラムの上が 1-1/8 なので、OverDrive2 の TCR とちがって、そのまま付く)
    {
      key: "rimEm",
      id: "rimEm-2026-12-08",
      chip: "リムÉMONDA",
      short: "リムÉMONDA SLR",
      fixed: true,
      title: "リムのまま、さらに軽く: ÉMONDA SLR+SRAM RED 22(リムブレーキ・中古)",
      frameYear: "2018〜2020年モデル(リムブレーキ版)",
      price: [230000, 340000],
      parts: {
        frame: ["TREK ÉMONDA SLR フレーム(リムブレーキ・カーボン)", 640, { aero: "round" }, 85000],
        fork: ["ÉMONDA SLR フォーク(リムブレーキ・カーボン)", 313, null, 15000],
        wheels: ["SHIMANO DURA-ACE WH-9000-C24-CL + チタンQR", 1446, { rimFront: 24, rimRear: 24, discRear: false }, 60000],
        groupset: ["SRAM RED 22(右シフター・RD・クランク)+11速カセット+ダイレクトマウントのキャリパー+左ブレーキレバー+フロントシングル", 1930, null, 110000],
        seatpost: ["シートマストキャップ(Bontrager カーボン 135mm・フレームセットに付属)", 130, null, 0],
        cages: ["カーボンケージ1個+ボトル1本", 25, { bottles: 1 }, 3000, true],
      },
    },
    {
      key: "alt",
      id: "alt-2026-11-19",
      chip: "乗り換え",
      short: "TCR PRO",
      title: "乗り換え: TCR ADVANCED PRO DISC(中古)",
      frameYear: "2021〜2024年モデル(第9世代)",
      price: (typeof RimDisc !== "undefined" && RimDisc.discUsed) || [250000, 350000], // 相場は rimdisc.js(週に1回確かめる)
      parts: {
        frame: ["GIANT TCR ADVANCED PRO DISC フレーム(カーボン)", 900, { aero: "round" }, 110000],
        fork: ["TCR ADVANCED PRO DISC フォーク(カーボン)", 370, null, 25000],
        wheels: ["GIANT SLR 1 42 DISC(カーボン)", 1470, { rimFront: 42, rimRear: 42, discRear: false }, 60000],
        groupset: ["105 R7020 油圧ディスク 2×11", 2800, null, 55000],
        handlebar: ["GIANT CONTACT SL ハンドル", 250, null, 4000],
        stem: ["GIANT CONTACT SL ステム", 140, null, 3000],
        seatpost: ["TCR 専用 VARIANT シートポスト", 200, null, 8000],
      },
    },
    // エアロロード: PROPEL ADVANCED PRO(第3世代・2023〜2025年モデル・中古)。2026年3月に第4世代が出て、第3世代の中古が増えた。
    // 出典(2026-12 確認): 完成車 Pro 0 は 7.3kg(Giant JP)・SLR 1 50 DISC 1,518g(Giant)・CONTACT SLR AERO ハンドル 205g(Giant)。
    // 中古はヤフオクの落札(フレームセット 約18万円・アルテグラ Di2 の完成車 33万〜46万円)。フレーム・フォーク・ポスト・ステムの重さは目安(公表なし)
    {
      key: "propel",
      id: "propel-2026-12-07",
      chip: "Propel",
      short: "PROPEL PRO",
      fixed: true,
      title: "乗り換え: PROPEL ADVANCED PRO(エアロ・中古)",
      frameYear: "2023〜2025年モデル(第3世代)",
      price: [330000, 460000],
      parts: {
        frame: ["GIANT PROPEL ADVANCED PRO フレーム(エアロ・カーボン)", 960, { aero: "aero" }, 150000],
        fork: ["PROPEL ADVANCED PRO フォーク(エアロ・カーボン)", 420, null, 30000],
        wheels: ["GIANT SLR 1 50 DISC(カーボン・フックレス)", 1518, { rimFront: 50, rimRear: 50, discRear: false }, 70000],
        // フックレスのリムなので、対応するチューブレスタイヤにする
        tires: ["フックレス対応 チューブレス 28C ×2", 640, { width: 28 }, 16000, true],
        tubes: ["シーラント(チューブレス)", 80, null, 2500, true],
        groupset: ["ULTEGRA Di2 R8170 油圧ディスク 2×12", 2550, null, 140000],
        handlebar: ["GIANT CONTACT SLR AERO ハンドル(カーボン)", 205, { type: "aero" }, 25000],
        stem: ["GIANT CONTACT SL AERO ステム(PROPEL 専用)", 150, null, 8000],
        seatpost: ["PROPEL 専用 エアロシートポスト(フレームセットに付属)", 240, null, 0],
      },
    },
    {
      key: "alt2",
      id: "alt2-2026-11-19",
      chip: "乗り換え SL",
      short: "TCR SL",
      title: "乗り換え: TCR ADVANCED SL DISC(中古)",
      frameYear: "2021〜2024年モデル(第9世代)",
      price: [450000, 700000],
      parts: {
        frame: ["GIANT TCR ADVANCED SL DISC フレーム(カーボン)", 855, { aero: "round" }, 200000],
        fork: ["TCR ADVANCED SL DISC フォーク(カーボン)", 340, null, 30000],
        wheels: ["CADEX 42 DISC(カーボン)", 1370, { rimFront: 42, rimRear: 42, discRear: false }, 130000],
        groupset: ["ULTEGRA Di2 R8170 油圧ディスク 2×12", 2550, null, 140000],
        handlebar: ["GIANT CONTACT SLR ハンドル", 220, null, 15000],
        stem: ["GIANT CONTACT SLR ステム", 120, null, 8000],
        seatpost: ["TCR SL 専用 シートポスト", 140, null, 10000],
      },
    },
    // ランクAに届く構成: 乗り換えSLをもとに、乗り心地と丈夫さの点が上がるパーツに替える
    {
      key: "rankA",
      id: "rankA-2026-11-19",
      chip: "A: TCR SL+CADEX",
      aim: "A",
      short: "TCR SL+CADEX",
      fixed: true,
      title: "ランクA構成: TCR SL+チューブレス28C",
      frameYear: "2021〜2024年モデル(第9世代)",
      price: [520000, 780000],
      parts: {
        frame: ["GIANT TCR ADVANCED SL DISC フレーム(カーボン)", 855, { aero: "round" }, 200000],
        fork: ["TCR ADVANCED SL DISC フォーク(カーボン)", 340, null, 30000],
        wheels: ["CADEX 42 DISC(カーボン)", 1370, { rimFront: 42, rimRear: 42, discRear: false }, 130000],
        tires: ["Panaracer AGILEST DURO TLR 28C チューブレス ×2", 660, { width: 28 }, 16000, true],
        tubes: ["シーラント(チューブレス)", 80, null, 2500, true],
        groupset: ["ULTEGRA Di2 R8170 油圧ディスク 2×12", 2550, null, 140000],
        handlebar: ["GIANT CONTACT SLR ハンドル(カーボン)", 220, null, 15000],
        stem: ["GIANT CONTACT SLR ステム", 120, null, 8000],
        seatpost: ["TCR SL 専用 シートポスト(カーボン)", 140, null, 10000],
        bartape: ["厚手バーテープ", 80, null, 3000, true],
      },
      items: ["s-power-expert", "d-me700"],
    },
    // ランクSをねらう構成: 実在するパーツでいちばん点が高かった組み合わせ(超軽量フレーム+軽量ホイール+丈夫なチューブレス)
    {
      key: "rankS",
      id: "rankS-2026-11-19",
      chip: "S: S-WORKS Aethos",
      aim: "S",
      short: "S-WORKS Aethos",
      fixed: true,
      title: "ランクS構成: S-WORKS Aethos 6.5kg",
      frameYear: "2021〜2024年モデル(初代)",
      price: [1800000, 2300000],
      parts: {
        frame: ["S-WORKS Aethos フレーム(カーボン)", 585, { aero: "round" }, 320000],
        fork: ["S-WORKS Aethos フォーク(カーボン)", 270, null, 40000],
        wheels: ["Lightweight Obermayer EVO(カーボン 48mm)", 1200, { rimFront: 48, rimRear: 48, discRear: false }, 550000],
        tires: ["Panaracer AGILEST DURO TLR 28C チューブレス ×2", 660, { width: 28 }, 16000, true],
        tubes: ["シーラント(チューブレス)", 80, null, 2500, true],
        groupset: ["DURA-ACE Di2 R9270 油圧ディスク 2×12", 2440, null, 280000],
        handlebar: ["カーボン 一体型エアロハンドル", 320, { type: "integrated" }, 35000],
        stem: ["一体型ハンドルに含む", 0],
        seatpost: ["RITCHEY WCS Carbon Link FlexLogic", 190, null, 18000],
        bartape: ["厚手バーテープ", 80, null, 3000, true],
        cages: ["カーボンケージ1個+ボトル1本", 25, { bottles: 1 }, 3000, true],
        accessories: ["なし(ライト・サイコンを外す)", 0],
      },
      items: ["s-power-expert", "d-me700"],
    },
  ];
  // 装着済みから替えるパーツの値段の目安(中古の想定。消耗品は新品)。同じパーツなら null
  function upCost(k, slotId) {
    const p = (G.builds[k] || {}).parts[slotId];
    const o = G.builds.current.parts[slotId] || {};
    if (!p || k === "current" || p.mounted === false || (o.name === p.name && o.g === p.g)) return null;
    let yen = 0, isNew = false, known = false;
    const it = p.shop && p.shop.id ? Catalog.byId(p.shop.id) : null;
    const pl = ALT_PLANS.find((x) => x.key === k);
    const pp = pl && pl.parts[slotId];
    if (it) (yen += Catalog.cost(it, true)), (isNew = !it.used), (known = true);
    else if (pp && pp[0] === p.name && pp[3] != null) (yen += pp[3]), (isNew = !!pp[4]), (known = true);
    for (const id of (p.shopDeltas || []).filter((d) => !(o.shopDeltas || []).includes(d))) {
      const d = Catalog.byId(id);
      if (!d) continue;
      if (!known) isNew = !d.used; // 中古の出回らないもの(チタンQRなど)は「新品」と出す
      yen += Catalog.cost(d, true);
      known = true;
    }
    return known && yen > 0 ? { yen, isNew } : null;
  }
  const upTotal = (k) => Parts.SLOTS.reduce((s, sl) => s + ((upCost(k, sl.id) || {}).yen || 0), 0);
  const yenHtml = (c) => (c ? `<span class="mx-yen">${c.isNew ? "新品" : "中古"} ${Catalog.yen(c.yen)}</span>` : "");
  // 構成ごとの設計思想(一覧で構成を押すと下に出す)
  const PHILOSOPHY = {
    current: ["毎日の通勤で使える丈夫さを優先", ["エスケープR3をドロップハンドルにして、消耗品とポジションを整えた状態", "お金をかける前に、腰の張りはまずポジションで減らす", "ここが比べるときの基準(差はすべてこの構成との差)"]],
    next: ["R3を延命する。回る部分だけ軽くする", ["リムブレーキのまま、中古で安くなった上級パーツを使う", "主役はホイール。外周が軽くなると、信号からの加速がいちばん変わる", "弱点: リムブレーキ用のパーツは、次のバイクに持っていけない"]],
    rimSL: ["リムブレーキのまま、フレームを最上位のカーボンに", ["TCR ADVANCED SL のリムブレーキ版(中古・11万円前後)。フレームとフォークで約1.2kg軽くなる", "ホイール(C24)と10速のコンポはリム最上級と同じ。ブレーキはロード用のキャリパーに", "ディスクに乗り換えるより安い", "弱点: リムブレーキの最終世代なので、新しい部品(ホイールなど)は今後減っていく"]],
    rimEm: ["リムブレーキのまま、いちばん軽い部類のフレームとコンポに", ["TREK ÉMONDA SLR のリムブレーキ版(2018〜2020年)。フレームは公称640gで、リムブレーキの量産フレームでは最軽量級", "コンポは、機械式でいちばん軽い部類の SRAM RED 22(11速)。ホイールは同じ C24(ブレーキ面がアルミで、雨でも効く)", "シートマストはキャップ式で、切らずに高さを合わせられる。コラムの上が 1-1/8 なので、今のハンドルとステムをそのまま使える", "弱点: ブレーキはダイレクトマウント専用で、別に買う。BB90 はベアリングの入る穴がすり減ることがあるので、買う前に確認。RED 22 のクランクを歯1枚にするには、取り付け穴の合う歯が要る(お店に相談)", "重さはメーカーの公称(塗装・サイズで増える)。値段は、少ない落札の例からの目安", "もっと軽くするなら、カーボンのチューブラーホイール(WH-9000-C24-TU 公称1,168g)。ただ、丈夫なタイヤだと差は約60gで、雨のブレーキが弱くなるので、ここには入れていない"]],
    alt: ["乗り換えの入り口。フレームとブレーキを新しい世代に", ["カーボンフレーム+油圧ディスクで、重さと雨の日のブレーキが大きく変わる", "変速は機械式の105。こわれにくく、直すのも安い", "R3に同じ金額をかけるより、伸びが大きい"]],
    propel: ["平地の速さを優先したエアロロード", ["第3世代(2023〜2025年)。新型が出て中古が増えた", "TCR より空気抵抗が小さい。そのぶん重く、乗り心地は硬め", "ハンドル・ステム・ポストは専用品。ホイールはフックレス(対応タイヤが必要)", "フレーム・フォーク・ポストの重さは目安(公表なし)"]],
    alt2: ["軽さを最優先にした乗り換え", ["最上位のカーボンフレーム+カーボンスポークのホイール+電動変速", "登りと加速がいちばん伸びる", "弱点: タイヤが25Cのままなので、乗り心地と丈夫さの点は伸びない"]],
    rankA: ["軽さだけでなく、乗り心地と丈夫さで点を取る", ["乗り換えSLに、28Cチューブレス・幅広サドル・厚手バーテープを足す", "約560g重くなるが、総合点は上がる(点は7項目の合計なので)", "乗った後の腰の張りにも合う方向。乗り換えSLからの追加は少額"]],
    rankS: ["実在するパーツで出せる上限", ["超軽量の丸パイプフレーム+約1,200gのホイール+最上位コンポで6.5kg", "それでも今の体重ではAランク。点の大半は「体重+バイク」で決まるため", "Sランクはパーツだけでは届かず、体重とセットで目指す構成"]],
  };
  // その構成でランク target に届く体重(kg)。届かなければ null
  const rankWMemo = new Map();
  function rankWeight(k, target) {
    const b = G.builds[k];
    const key = k + "|" + target + "|" + G.body.weight + "|" + JSON.stringify([b.parts, b.pos, b.geo]).length + "|" + bikeGrams(b);
    if (rankWMemo.has(key)) return rankWMemo.get(key);
    const need = target === "S" ? 800 : 680;
    const tire = (b.parts.tires && b.parts.tires.attrs && b.parts.tires.attrs.width) || 28;
    const aero = Parts.aeroOf(b.parts);
    const bikeKg = bikeGrams(b) / 1000;
    const minW = Math.round(20 * G.body.height * G.body.height);
    let out = null;
    for (let w = Math.floor(G.body.weight); w >= minW; w--) {
      const fit = Fit.compute({ geo: b.geo, pos: b.pos, aero, wheelRadius: 0.311 + tire / 1000 }, Object.assign({}, G.body, { weight: w }), { coarse: true });
      const perf = Fit.performance(fit.cda.total, w + bikeKg, Parts.rotatingKg(b.parts));
      if (Stats.compute(b, { fit, bikeKg, perf }).total >= need) { out = w; break; }
    }
    rankWMemo.set(key, out);
    return out;
  }
  const altKeys = () => ALT_PLANS.map((x) => x.key).filter((k) => G.builds[k]);
  function ensureAlt() {
    if (!G.builds || !G.builds.current) return;
    G.altPlans = G.altPlans || {};
    let changedAny = false;
    for (const pl of ALT_PLANS) {
      if (G.builds[pl.key] && G.altPlans[pl.key] === pl.id) continue;
      const alt = JSON.parse(JSON.stringify(G.builds.current));
      alt.name = pl.title;
      alt.geo = Object.assign({}, Fit.DEFAULT_GEO); // ロードバイクの形
      for (const [slot, [name, g, attrs]] of Object.entries(pl.parts)) alt.parts[slot] = { name, g, mounted: true, attrs: Object.assign({}, (alt.parts[slot] || {}).attrs || {}, attrs || {}) };
      for (const id of pl.items || []) {
        const it = Catalog.byId(id);
        if (it) Catalog.apply(alt, it);
      }
      G.builds[pl.key] = alt;
      G.altPlans[pl.key] = pl.id;
      changedAny = true;
    }
    // アセンブル表には「実測から逆算」の注記を出さない(前の版で付けた名前を、どの構成でも直す)
    for (const bk of Object.values(G.builds))
      for (const k of ["frame", "fork"]) {
        const p2 = bk && bk.parts && bk.parts[k];
        if (p2 && /(実測から逆算)/.test(p2.name || "")) (p2.name = p2.name.replace("(実測から逆算)", "")), (changedAny = true);
      }
    if (changedAny) Store.setGarage(G);
  }

  const save = () => Store.setGarage(G);
  const other = () => (G.active === "current" ? "next" : G.active === "next" ? "current" : "current");
  const B = (k = G.active) => G.builds[k];

  function input(k, extraPos) {
    return inputOf(B(k), extraPos);
  }
  function inputOf(b, extraPos) {
    const tire = (b.parts.tires && b.parts.tires.attrs && b.parts.tires.attrs.width) || 28;
    return { geo: b.geo, pos: Object.assign({}, b.pos, extraPos || {}), aero: Parts.aeroOf(b.parts), wheelRadius: 0.311 + tire / 1000 };
  }

  function calc(k = G.active) {
    return calcBuild(B(k));
  }
  // ---------- 実測の重さ ----------
  // はかりで量った重さを入れると、パーツの合計との差(G.measured.offset)を覚えて、どの構成にも同じ差を足す。
  // パーツを替えれば、そのぶんだけ実測ベースの重さも動く
  const accGrams = (b) => (b.parts.accessories && b.parts.accessories.mounted !== false ? +b.parts.accessories.g || 0 : 0);
  function bikeGrams(b) {
    return Math.max(0, Parts.totalGrams(b.parts) + ((G.measured && G.measured.offset) || 0));
  }
  function setMeasured(kg, exclAcc) {
    const cur = G.builds.current;
    const sum = Parts.totalGrams(cur.parts) - (exclAcc ? accGrams(cur) : 0);
    G.measured = { kg, exclAcc: !!exclAcc, offset: Math.round(kg * 1000 - sum), at: Date.now() };
  }
  // 装着済みの更新と乗り換えプランは、setMeasured・accGrams ができてから
  applyCurrentFix();
  // 装着済みの一体型ハンドルは幅380mm(芯-芯)。幅がまだ初期値(400mm)のままの構成だけ、一度だけ合わせる
  // (装着済みと、同じ一体型ハンドルを引き継いだ構成。あとからガレージの「ハンドル」の幅で変えられる)
  const MY_BAR_WIDTH = 0.38;
  if (G.builds && G.builds.current && !G.barWidthFix) {
    for (const [k, b] of Object.entries(G.builds)) {
      if (!b || !b.pos) continue;
      const atDefault = b.pos.barWidth == null || Math.abs(b.pos.barWidth - Fit.DEFAULT_POS.barWidth) < 1e-6;
      if (atDefault && (k === "current" || /一体型/.test((b.parts && b.parts.handlebar && b.parts.handlebar.name) || ""))) b.pos.barWidth = MY_BAR_WIDTH;
    }
    G.barWidthFix = { w: MY_BAR_WIDTH, at: Date.now() };
    Store.setGarage(G);
  }
  // 消した列(リム最上級)の構成は片づける
  if (G.builds && G.builds.rimMax) {
    delete G.builds.rimMax;
    if (G.altPlans) delete G.altPlans.rimMax;
    if (G.active === "rimMax") G.active = "next";
    save();
  }
  // チタンQRは、ホイールのクイックリリースを替えるもの(前は「その他(ライト・サイコン)」に付けていた)
  (function moveQr() {
    let moved = false;
    for (const b of Object.values(G.builds || {})) {
      const a = b.parts && b.parts.accessories;
      if (!a || !(a.shopDeltas || []).includes("a-ti-qr")) continue;
      a.shopDeltas = a.shopDeltas.filter((x) => x !== "a-ti-qr");
      a.g = (+a.g || 0) + 70;
      a.name = String(a.name || "").replace(/ \+ チタンQR$/, "");
      if (!a.shopDeltas.length) delete a.shopDeltas;
      const it = Catalog.byId("a-ti-qr");
      if (it && b.parts.wheels) Catalog.apply(b, it);
      moved = true;
    }
    if (moved) save();
  })();
  ensureAlt();
  // ホイールの重さに、付属のクイック(約130g)を足す(2026-12-08。前は、公表の重さ=クイックなしを、そのまま入れていた)
  (function fixWheelQr() {
    let fixed = false;
    for (const b of Object.values(G.builds || {})) {
      const p = b && b.parts && b.parts.wheels;
      if (!p) continue;
      const it = p.shop && p.shop.id ? Catalog.byId(p.shop.id) : null;
      if (it && it.qr) {
        // 前の重さ(公表の重さ − 足した小物の分)のままなら、クイックの分を足す
        const dl = (p.shopDeltas || []).map((id) => Catalog.byId(id)).filter((d) => d && d.kind === "delta").reduce((a, d) => a + (d.deltaG || 0), 0);
        if (+p.g === it.gBare - dl) (p.g = it.g - dl), (fixed = true);
      } else if (!it && p.name === "SHIMANO DURA-ACE WH-9000-C24-CL + チタンQR" && +p.g === 1316) (p.g = 1446), (fixed = true); // リムTCR SL(名前だけで入っている)
    }
    if (fixed) save();
  })();
  // リムTCR SL のタイヤが AGILEST LIGHT のままなら、装着済みのタイヤ(AGILEST 25C)にする。ほかの部位は触らない
  (function fixRimSLTires() {
    const rs = G.builds && G.builds.rimSL, cur = G.builds && G.builds.current;
    if (!rs || !rs.parts || !isLight(rs.parts.tires) || !cur || !cur.parts || !cur.parts.tires) return;
    rs.parts.tires = JSON.parse(JSON.stringify(cur.parts.tires));
    save();
  })();

  // 重さが「目安」のままの部位(マイパーツでもカタログのパーツでもない)
  function roughSlots(b) {
    return Parts.SLOTS.filter((sl) => {
      const p = b.parts[sl.id];
      if (!p || p.mounted === false || (sl.id === "stem" && barIntegrated(b))) return false;
      return !p.libId && !p.shop && !(p.components || []).some((c) => c.libId);
    });
  }
  function measuredHtml() {
    const cur = G.builds.current;
    const sum = Parts.totalGrams(cur.parts);
    const m = G.measured;
    const rough = roughSlots(cur);
    const sign = (g) => (g > 0 ? "+" : g < 0 ? "−" : "±") + Math.abs(g).toLocaleString() + "g";
    return `<section class="card g-measured">
      <h2>⚖️ 実測の重さ</h2>
      ${
        m
          ? `<p class="g-meas-main">実測 <b>${m.kg.toFixed(2)}kg</b>${m.exclAcc ? "(ライト・サイコンなし)" : ""} / パーツの合計 ${(sum / 1000).toFixed(2)}kg <em class="${Math.abs(m.offset) > 300 ? "warn" : ""}">差 ${sign(m.offset)}</em></p>
             <p class="small">性能の計算・ランク・比較には、実測に合わせた重さ(装着済み ${(bikeGrams(cur) / 1000).toFixed(2)}kg・NEW ${(bikeGrams(G.builds.next) / 1000).toFixed(2)}kg)を使っています。パーツを替えると、そのぶんだけ動きます。</p>
             ${Math.abs(m.offset) > 300 && rough.length ? `<p class="notice warn small">差が大きめです。重さが「目安」のままの部位: ${rough.map((sl) => esc(sl.name)).join("・")}。実物の重さを入れると合ってきます。</p>` : ""}`
          : `<p class="small">はかりで量った重さを入れると、パーツの合計とのずれを直して、性能の計算やランクに実測の重さを使います。</p>`
      }
      <div class="g-meas-form">
        <label class="g-in"><input type="number" inputmode="decimal" id="meas-kg" step="0.01" min="3" max="30" value="${m ? m.kg : ""}" placeholder="8.60" /><em>kg</em></label>
        <button class="btn sub" data-meas="save">${m ? "更新" : "入れる"}</button>
        ${m ? `<button class="link danger" data-meas="clear">消す</button>` : ""}
      </div>
      <label class="check"><input type="checkbox" id="meas-noacc" ${!m || m.exclAcc ? "checked" : ""} /><span>ライト・サイコンなど(「その他」の部位)を外して量った</span></label>
      <p class="muted small">「装着済み」のバイクの重さとして扱います。体重計なら、自転車を持って乗った重さから自分の体重を引くと量れます。</p>
    </section>`;
  }

  // 好きな構成(付けたらどうなるかの試算など)の計算
  function calcBuild(b) {
    const fit = Fit.compute(inputOf(b), G.body);
    const bikeKg = bikeGrams(b) / 1000;
    const rot = Parts.rotatingKg(b.parts);
    const perf = Fit.performance(fit.cda.total, G.body.weight + bikeKg, rot);
    return { fit, bikeKg, rot, perf };
  }

  // ---------- 表示用 ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const mm = (m) => Math.round(m * 1000);
  const kgTxt = (kg) => kg.toFixed(2) + " kg";

  // 差の表示。lowerIsBetter なら小さい方が良い
  function delta(a, b, digits, unit, lowerIsBetter) {
    const d = b - a;
    if (Math.abs(d) < Math.pow(10, -digits) / 2) return `<span class="d same">±0</span>`;
    const good = lowerIsBetter ? d < 0 : d > 0;
    return `<span class="d ${good ? "good" : "bad"}">${d > 0 ? "▲" : "▼"}${Math.abs(d).toFixed(digits)}${unit}</span>`;
  }

  // ---------- 画面の骨組み(3Dの入れ物は作り直さない) ----------
  el.innerHTML = `
    <header class="topbar"><div class="topbar-inner g-top"><a href="index.html" class="g-back">←</a>RIDE <span>ASSEMBLY</span><a href="race.html" class="g-city" title="実際の街で、ロードバイクのレースを走る">🏁 レース<i>デュエル</i></a></div></header>
    <div class="g-stage" id="stage">
      ${has3D ? "" : `<p class="g-no3d">3D表示を読み込めませんでした。通信状況を確認してください。数値の計算はこのまま使えます。</p>`}
      <div class="g-builds" id="builds"></div>
      <div class="g-tools" id="tools"></div>
    </div>
    <div class="g-summary" id="summary"></div>
    <nav class="g-tabs" id="tabs"></nav>
    <main class="main g-main" id="panel"></main>`;

  // 左のガレージのバイクを、写真から作ったバイク(GIANT TCR)にする
  // (最初はオフ: パーツを組んだ3Dのバイク。上から見ると板に見えてしまうため)
  let pbikeOn = false;
  try {
    pbikeOn = localStorage.getItem("garage_pbike2") === "1";
  } catch (e) {}
  const stage = document.getElementById("stage");
  if (has3D) {
    try {
      View3D.create(stage);
      View3D.setPhotoBike(pbikeOn);
      View3D.onClerk(() => openClerk());
      setTimeout(scanInit, 800);
      if (typeof MonsterArt !== "undefined") MonsterArt.load().then(() => renderPanel());
    } catch (e) {
      console.error("3D init failed", e);
      stage.insertAdjacentHTML("afterbegin", `<p class="g-no3d">この端末では3D表示を使えません。数値の計算はこのまま使えます。</p>`);
    }
  }

  let pending3D = false;
  function refresh3D() {
    if (!has3D || pending3D) return;
    pending3D = true;
    requestAnimationFrame(async () => {
      pending3D = false;
      try {
        const decals = await loadDecals(B());
        // 装着済み(いまのバイク)は実車の形、ほかの構成(乗り換えなど)は TCR の形で描く
        View3D.setModel(Fit.compute(input(G.active), G.body), Object.assign({}, B(), { look: G.active === "current" ? "mine" : "tcr" }), G.body, decals);
        if (selected) View3D.highlight(selected, false);
        playFx();
      } catch (e) {
        // 3Dが使えなくても数値は出す(原因はコンソールに残す)
        console.error("3D model:", e);
      }
    });
  }

  // 写真のデザインを3Dに貼れる部位と、写真の撮り方
  const DECAL_SLOTS = ["frame", "wheels", "saddle", "handlebar", "bartape"];
  const DECAL_HELP = {
    frame: "横から撮った写真で、後輪の軸・BB・ヘッドチューブの上端をタップします。ロゴや塗装がそのまま3Dのフレームに貼られます。",
    wheels: "横から撮った写真で、ハブの中心とリムの外側の縁をタップします。リムとタイヤのロゴが3Dのホイールに貼られます。",
    saddle: "真上から(先端を上にして)撮った写真で、サドルの先端と後ろの端をタップします。表面の柄やロゴが3Dのサドルに貼られます。",
    handlebar: "正面から撮った写真で、左右のドロップの下の端をタップします。ロゴや柄が3Dのハンドル(一体型ならステムも)に貼られます。",
    bartape: "バーテープを巻いたハンドルを正面から撮った写真で、左右のドロップの下の端をタップします。テープの色や柄が3Dに貼られます。",
  };

  // 付けているパーツのうち、写真を3Dに貼るもの(写真のURLを用意する)
  async function loadDecals(build) {
    const out = {};
    for (const slot of Parts.SLOTS.map((x) => x.id)) {
      const p = build.parts[slot];
      if (!p || !p.decal || !p.decal.photoId || p.mounted === false) continue;
      let url = photoUrls[p.decal.photoId];
      if (!url) {
        const blob = await Library.getPhoto(p.decal.photoId).catch(() => null);
        if (!blob) continue;
        url = photoUrls[p.decal.photoId] = URL.createObjectURL(blob);
      }
      out[slot] = Object.assign({ url }, p.decal);
    }
    return out;
  }

  function renderBuilds() {
    document.getElementById("builds").innerHTML = ["current", "next", ...ALT_PLANS.map((x) => x.key)]
      .filter((k) => G.builds[k])
      .map((k) => `<button class="g-chip ${G.active === k ? "on" : ""}" data-build="${k}">${k === "current" ? "装着済み" : k === "next" ? "NEW" : ALT_PLANS.find((x) => x.key === k).chip}<small>${esc(G.builds[k].name)}</small></button>`)
      .join("");
  }

  function renderTools() {
    document.getElementById("tools").innerHTML = `
      <button class="g-tool ${mode === "ride" ? "on" : ""}" data-tool="mode">${mode === "ride" ? "🚴 乗車" : "🔧 整備"}</button>
      <button class="g-tool ${exploded ? "on" : ""}" data-tool="explode">💥 分解</button>
      <button class="g-tool ${pedaling ? "on" : ""}" data-tool="pedal">${pedaling ? "⏸" : "▶"} ペダル</button>
      <button class="g-tool ${flow ? "on" : ""}" data-tool="flow" ${mode === "ride" ? "" : "disabled"}>💨 流れ</button>
      <button class="g-tool" data-tool="view">👁 ${VIEWS[viewIdx].label}</button>
      ${has3D && typeof BikeSpin !== "undefined" ? `<button class="g-tool ${pbikeOn ? "on" : ""}" data-tool="pbike" title="写真から作ったバイク(GIANT TCR)。オフにすると、パーツを組んだ3Dのバイク">🚲 実写</button>` : ""}
      ${has3D ? `<button class="g-tool ${photoOn ? "on" : ""}" data-tool="photo">📸 写真</button><button class="g-tool" data-tool="movie">🎬 動画</button>` : ""}
      ${has3D && scan.blob ? `<button class="g-tool ${G.scan && G.scan.on ? "on" : ""}" data-tool="scan">📦 スキャン</button>` : ""}
      <button class="g-tool" data-tool="sound" aria-label="効果音">${Sfx.muted ? "🔇" : "🔊"}</button>`;
  }

  // 写真モード(光を何百回も計算して、写真のように描く)
  let photoOn = false;
  function photoStatus(st) {
    let el2 = document.getElementById("photo-st");
    if (!st.on && !st.loading && !st.error) {
      if (el2) el2.remove();
      if (photoOn) (photoOn = false), renderTools();
      return;
    }
    if (!el2) {
      stage.insertAdjacentHTML("beforeend", `<div class="g-photo-st" id="photo-st"></div>`);
      el2 = document.getElementById("photo-st");
    }
    if (st.error) {
      el2.textContent = "⚠️ " + st.error;
      photoOn = false;
      renderTools();
      return;
    }
    const pct = Math.min(100, Math.round((st.samples / st.max) * 100));
    el2.innerHTML = st.hq
      ? "📸 この端末のGPUでは光の計算が重すぎたので、高画質モード(止めると細かく描き直す)にしました"
      : st.retry
      ? `📸 GPUに重すぎたので、軽い設定(${st.retry + 1}/3)でやり直しています…`
      : st.loading
      ? "📸 写真モードを準備しています…"
      : st.moving
        ? "📸 動かすのを止めると、写真のように描き始めます"
        : `📸 ${st.samples < st.max ? "光を計算中" : "完成"} <b>${pct}%</b><i style="width:${pct}%"></i>`;
  }

  // ---------- アセンブル(性能のバー) ----------
  // 同じ構成を何度も計算しないように、結果を覚えておく
  const statsMemo = new Map();
  const statsOf = (b) => {
    const key = JSON.stringify([b.parts, b.pos, b.geo, G.body, G.measured && G.measured.offset]);
    if (!statsMemo.has(key)) {
      if (statsMemo.size > 40) statsMemo.clear();
      statsMemo.set(key, Stats.compute(b, calcBuild(b)));
    }
    return statsMemo.get(key);
  };
  // 生の値の差を、単位つきで(重さは g、ほかは表示の単位)
  function rawDelta(k, d) {
    if (k === "weight") return `${d > 0 ? "+" : "−"}${Math.abs(Math.round(d * 1000))}g`;
    const dig = k === "aero" ? 3 : k === "climb" || k === "accel" ? 2 : k === "speed" ? 1 : 0;
    const unit = k === "speed" ? "km/h" : k === "climb" ? "分" : k === "accel" ? "秒" : "";
    return `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(dig)}${unit}`;
  }

  // 性能は7角形のグラフで(オレンジ=選んでいる構成、白の点線=比べる相手)
  function radarSvg(a, o) {
    const N = Stats.ROWS.length, R = 100;
    const pt = (i, r) => {
      const t = -Math.PI / 2 + (i * 2 * Math.PI) / N;
      return [Math.cos(t) * r, Math.sin(t) * r];
    };
    const poly = (st) => Stats.ROWS.map((r, i) => pt(i, Math.max(4, (st.v[r.k].bar / 100) * R)).map((x) => x.toFixed(1)).join(",")).join(" ");
    const ring = (f) => Stats.ROWS.map((_, i) => pt(i, R * f).map((x) => x.toFixed(1)).join(",")).join(" ");
    const labels = Stats.ROWS.map((r, i) => {
      const [x, y] = pt(i, R + 16);
      const va = a.v[r.k], vo = o.v[r.k];
      const db = va.bar - vo.bar, d = va.raw - vo.raw;
      const show = Math.abs(db) >= 0.5;
      const dtxt = show ? (r.k === "comfort" || r.k === "durability" ? `${db > 0 ? "▲" : "▼"}${Math.abs(Math.round(db))}` : rawDelta(r.k, d)) : "";
      const anchor = Math.abs(x) < 12 ? "middle" : x > 0 ? "start" : "end";
      const dy = y < -R * 0.7 ? -14 : y > R * 0.5 ? 6 : -4;
      return `<g transform="translate(${x.toFixed(1)} ${(y + dy).toFixed(1)})" text-anchor="${anchor}">
        <text class="rd-en">${r.en}</text>
        <text class="rd-val" y="13">${va.text}${dtxt ? `<tspan class="${db > 0 ? "up" : "down"}" dx="4">${dtxt}</tspan>` : ""}</text>
        <text class="rd-ja" y="24">${r.ja}</text></g>`;
    }).join("");
    return `<svg class="ac-radar" viewBox="-235 -150 470 300" role="img" aria-label="性能の7角形グラフ">
      ${[0.25, 0.5, 0.75, 1].map((f) => `<polygon class="rd-ring" points="${ring(f)}"/>`).join("")}
      ${Stats.ROWS.map((_, i) => `<line class="rd-axis" x1="0" y1="0" x2="${pt(i, R)[0].toFixed(1)}" y2="${pt(i, R)[1].toFixed(1)}"/>`).join("")}
      <polygon class="rd-other" points="${poly(o)}"/>
      <polygon class="rd-me" points="${poly(a)}"/>
      ${Stats.ROWS.map((r, i) => `<circle class="rd-dot" r="3" cx="${pt(i, Math.max(4, (a.v[r.k].bar / 100) * R))[0].toFixed(1)}" cy="${pt(i, Math.max(4, (a.v[r.k].bar / 100) * R))[1].toFixed(1)}"/>`).join("")}
      ${labels}
    </svg>`;
  }

  function renderSummary() {
    const a = statsOf(B());
    const o = statsOf(B(other()));
    const name = other() === "next" ? "NEW" : "装着済み";
    const dt = a.total - o.total;
    document.getElementById("summary").innerHTML = `
      <div class="ac-head">
        <div class="ac-rank rank-${a.rank}"><small>RANK</small><b>${a.rank}</b></div>
        <div class="ac-total"><small>TOTAL SCORE</small><b>${a.total}</b>${dt ? `<em class="${dt > 0 ? "up" : "down"}">${dt > 0 ? "▲" : "▼"}${Math.abs(dt)}</em>` : ""}</div>
        <div class="ac-cost"><small>PARTS VALUE</small><b>${a.value ? Catalog.yen(a.value) : "—"}</b></div>
      </div>
      <div class="ac-radar-wrap">${radarSvg(a, o)}
        <div class="ac-side">
          <small class="ac-side-h">構成のランク(押すと切り替え)</small>
          ${["current", "next", ...altKeys()].map((k) => {
            const st = k === G.active ? a : statsOf(G.builds[k]);
            const aimNote = (kk, s2) => {
              const pl2 = ALT_PLANS.find((x) => x.key === kk);
              if (!pl2 || !pl2.aim || s2.rank === pl2.aim || (pl2.aim === "A" && s2.rank === "S")) return "";
              const w = rankWeight(kk, pl2.aim);
              return w ? `いまの体重ではランク${s2.rank}。${w}kgで${pl2.aim}` : `いまの体重ではランク${s2.rank}`;
            };
            const pl = ALT_PLANS.find((x) => x.key === k);
            const label = k === "current" ? "装着済み" : k === "next" ? "NEW" : pl.chip;
            return `<button class="ac-b ${k === G.active ? "on" : ""}" data-build="${k}"><i class="rank-${st.rank}">${st.rank}</i><span>${label}<small>${esc(aimNote(k, st) || G.builds[k].name)}</small></span><b>${st.total}</b><em>${(bikeGrams(G.builds[k]) / 1000).toFixed(2)}kg</em></button>`;
          }).join("")}
          <p class="ac-side-n">${a.total >= 800 ? "ランクSです" : a.total >= 680 ? `ランクSまで あと${800 - a.total}点` : `ランクAまで あと${680 - a.total}点・Sまで あと${800 - a.total}点`}<br />体重${G.body.weight}kgで計算。A: 680点〜 / S: 800点〜</p>
        </div>
      </div>
      ${(() => {
        const ph = PHILOSOPHY[G.active];
        if (!ph) return "";
        const pl = ALT_PLANS.find((x) => x.key === G.active);
        const cost = G.active === "current" ? 0 : upTotal(G.active);
        return `<div class="ac-phil"><small>この構成の設計思想 ・ ${G.active === "current" ? "装着済み" : G.active === "next" ? "NEW" : esc(pl.chip)}</small><strong>${esc(ph[0])}</strong><ul>${ph[1].map((x) => `<li>${esc(x)}</li>`).join("")}${cost ? `<li>追加費用の目安: ${Catalog.yen(cost)}(中古の想定・工賃別)</li>` : ""}</ul></div>`;
      })()}
      <p class="g-vs"><i class="rd-key me"></i>選んでいる構成 <i class="rd-key other"></i>${name}(差はこれと比べた値)</p>`;
  }

  // 付けたらどう変わるか(カタログ・店員さんの候補の横に出す)
  function previewHtml(item) {
    const before = statsOf(B());
    const clone = JSON.parse(JSON.stringify(B()));
    Catalog.apply(clone, item);
    const after = statsOf(clone);
    const dt = after.total - before.total;
    const chips = Stats.ROWS.map((r) => ({ r, db: after.v[r.k].bar - before.v[r.k].bar }))
      .filter((x) => Math.abs(x.db) >= 1)
      .sort((a, b) => Math.abs(b.db) - Math.abs(a.db))
      .slice(0, 3)
      .map((x) => `<i class="${x.db > 0 ? "up" : "down"}">${x.r.ja}${x.db > 0 ? "▲" : "▼"}</i>`)
      .join("");
    const tier = Stats.tierOf(Catalog.cost(item), dt);
    return `<span class="ac-prev"><b class="tier tier-${tier.id}">${tier.label}</b><span class="${dt >= 0 ? "up" : "down"}">TOTAL ${dt >= 0 ? "+" : "−"}${Math.abs(dt)}</span>${chips}</span>`;
  }

  // 付け替え: 前後の性能を比べて、レア度に応じたエフェクトを出す
  // fn: 実際に付け替える処理。info: { slot, price, name }
  function equip(info, fn) {
    cell = null; // 付け替えたら、表に戻ってエフェクトを見せる
    const k = G.active;
    const before = statsOf(B(k));
    fn();
    const after = statsOf(B(G.active));
    const gain = after.total - before.total; // 見ていた構成と、付けたあとの構成の差
    const tier = Stats.tierOf(info.price || 0, gain);
    const diffs = Stats.ROWS.map((r) => ({ r, db: after.v[r.k].bar - before.v[r.k].bar, d: after.v[r.k].raw - before.v[r.k].raw }))
      .filter((x) => Math.abs(x.db) >= 0.5)
      .sort((a, b) => Math.abs(b.db) - Math.abs(a.db))
      .slice(0, 3);
    fxQueue = { info, tier, gain, diffs, rank: after.rank, bikeName: B(G.active).name };
    if (!has3D) setTimeout(playFx);
  }
  let fxQueue = null;
  // デュエルモード: 小物のパーツは、パーツとバイクの★を足して「ダブル・アッセンブル」(この遊びの言葉)
  const SMALL_PARTS = ["tubes", "cages", "accessories", "bartape", "pedals", "tires"];
  function assembleLine(info, lv, rank, bikeName) {
    const partLv = [2, 3, 4, 6, 8][lv] || 2;
    const bikeLv = { S: 10, A: 8, B: 6, C: 5, D: 4, E: 3 }[rank] || 4;
    const small = SMALL_PARTS.includes(info.slot);
    const total = Math.min(12, small ? partLv + bikeLv - 2 : bikeLv + (lv >= 3 ? 1 : 0));
    return small
      ? `<small class="syn">✦ DOUBLE ASSEMBLE ★${total} ✦</small><em class="syn-sub">パーツ★${partLv} + ${esc(bikeName || "バイク")}★${bikeLv}</em>`
      : `<small class="syn">✦ ACCEL ASSEMBLE ★${total} ✦</small>`;
  }
  function playFx() {
    if (!fxQueue) return;
    const { info, tier, gain, diffs, rank, bikeName } = fxQueue;
    fxQueue = null;
    const lv = Stats.TIERS.length - 1 - Stats.TIERS.indexOf(tier); // common=0 … legendary=4
    const duel = !!Store.prefs.duel;
    if (has3D && info.slot) View3D.equipFx(info.slot, duel ? "#3dff8a" : tier.color, lv, duel);
    if (duel && typeof DuelFx !== "undefined") {
      chibiJump();
      DuelFx.cutIn(SMALL_PARTS.includes(info.slot) ? `パーツ合体! ダブル・アッセンブル! 来い、${info.name || "新しいパーツ"}!` : `${info.name || "新しいパーツ"}、アクセル・アッセンブル!`, "you");
    }
    Sfx.equip(lv);
    let el2 = document.getElementById("ac-banner");
    if (el2) el2.remove();
    stage.insertAdjacentHTML(
      "beforeend",
      `<div class="ac-banner tier-${tier.id}" id="ac-banner" style="--tc:${tier.color}">
        ${duel ? assembleLine(info, lv, rank, bikeName) : `<small>${lv >= 2 ? "◆ " : ""}${tier.label}${lv >= 2 ? " ◆" : ""}</small>`}
        <strong>${esc(info.name || "")}</strong>
        <span>${gain ? `TOTAL ${gain > 0 ? "+" : "−"}${Math.abs(gain)}` : "ASSEMBLED"}${diffs.map((x) => ` ・ ${x.r.ja} ${x.r.k === "comfort" || x.r.k === "durability" ? (x.db > 0 ? "▲" : "▼") + Math.abs(Math.round(x.db)) : rawDelta(x.r.k, x.d)}`).join("")}</span>
      </div>`
    );
    el2 = document.getElementById("ac-banner");
    setTimeout(() => el2 && el2.classList.add("out"), 2600 + lv * 300);
    setTimeout(() => el2 && el2.remove(), 3300 + lv * 300);
  }

  function renderTabs() {
    const T = [
      ["parts", "🧰 パーツ"],
      ["fit", "🧍 フィッティング"],
      ["mon", "🐉 モンスター"],
    ];
    document.getElementById("tabs").innerHTML = T.map(([id, label]) => `<button class="g-tab ${tab === id ? "on" : ""}" data-tab="${id}">${label}</button>`).join("");
  }

  // デュエルモードのときは、3Dの左下にちびキャラ(設定で選んだ画像があればその画像)
  function renderChibi() {
    if (!stage) return;
    let c = document.getElementById("g-chibi");
    if (!Store.prefs.duel || typeof DuelFx === "undefined") {
      if (c) c.remove();
      return;
    }
    if (!c) {
      stage.insertAdjacentHTML("beforeend", `<div class="g-chibi" id="g-chibi"><div class="dl-chibi">${DuelFx.avatarHtml("you", "normal", true)}</div></div>`);
      c = document.getElementById("g-chibi");
    }
  }
  function chibiJump() {
    const c = document.querySelector("#g-chibi .dl-chibi");
    if (!c) return;
    c.classList.remove("jump");
    void c.offsetWidth;
    c.classList.add("jump");
  }

  function renderAll() {
    renderChibi();
    renderBuilds();
    renderTools();
    renderSummary();
    renderTabs();
    renderPanel();
    renderBubble();
  }

  // ---------- パーツ ----------
  function barIntegrated(b) {
    const h = b.parts.handlebar;
    return !!(h && h.mounted !== false && h.attrs && h.attrs.type === "integrated");
  }

  // 写真はあるのに、まだ3Dに貼る位置合わせをしていないマイパーツ
  function needsDecal(p, slot) {
    if (!p || !p.libId || !DECAL_SLOTS.includes(slot) || p.mounted === false) return false;
    const it = G.library.find((x) => x.id === p.libId);
    return !!(it && it.photoId && !it.decal);
  }

  // 部位まちがいっぽいパーツ(型番から見分ける。例: ホイールの欄にスプロケット CS-6700)
  function misfits(slot, p) {
    if (!p || p.mounted === false || typeof QuickAdd === "undefined") return [];
    const list = p.components && p.components.length ? p.components : [{ libId: p.libId || null, name: p.name }];
    return list
      .map((c) => ({ c, guess: QuickAdd.slotOfName(c.name) }))
      .filter((x) => x.guess && x.guess.slot !== slot)
      .map((x) => ({ libId: x.c.libId || null, name: x.c.name, to: x.guess.slot, what: x.guess.what || Parts.slotName(x.guess.slot), code: x.guess.code }));
  }

  // マイパーツを別の部位へ移す。付けていた所は、もう片方の構成のパーツ(なければ目安)に戻す
  function moveLib(id, to) {
    const it = libItem(id);
    if (!it) return;
    const from = it.slot;
    it.slot = to;
    for (const [k, b] of Object.entries(G.builds)) {
      const p = b.parts[from];
      if (!p) continue;
      const ci = (p.components || []).findIndex((c) => c.libId === id);
      if (ci >= 0) Library.removeComponent(b, from, ci, G.library);
      else if (p.libId === id) {
        const o = G.builds[k === "current" ? "next" : "current"].parts[from];
        const uses = (q) => q && (q.libId === id || (q.components || []).some((c) => c.libId === id));
        b.parts[from] = o && !uses(o) ? JSON.parse(JSON.stringify(o)) : Parts.defaultParts()[from];
      }
    }
  }

  // ---------- 組み合わせ表(縦: 部位、横: 装着済み / NEW) ----------
  let cell = null; // 開いているマス { slot, k }
  // アセンブル表の「装着済み」の列: はじめは、たたんでおく(細い帯だけ。押すと開く)。開け閉めは、この端末に覚える
  let mxCurOpen = false;
  try {
    mxCurOpen = localStorage.getItem("garage_mx_cur") === "1";
  } catch (e) {}
  let dataOpen = false; // 読み込み・バックアップの欄を開いているか
  let sheetEdit = false;

  function cellHtml(slotId, k) {
    const b = G.builds[k];
    const p = b.parts[slotId] || { name: "(なし)", g: 0 };
    const inBar = slotId === "stem" && barIntegrated(b);
    const off = !inBar && p.mounted === false;
    const it = p.libId ? libItem(p.libId) : null;
    const o = G.builds[k === "current" ? "next" : "current"].parts[slotId] || {};
    const diff = k === "next" && (o.name !== p.name || o.g !== p.g || (o.mounted === false) !== (p.mounted === false));
    const dg = (off ? 0 : +p.g || 0) - (o.mounted === false ? 0 : +o.g || 0);
    const warn = !inBar && misfits(slotId, p).length;
    // マスには写真もアイコンも置かない(部位は左の列でわかる。写真はマスを開いた画面で見る)
    return `<button class="mx-cell nothumb ${(cell ? cell.slot === slotId && cell.k === k : selected === slotId && G.active === k) ? "sel" : ""} ${off ? "off" : ""} ${diff ? "diff" : ""} ${warn ? "warn" : ""}" data-cell="${slotId}" data-k="${k}">
      <span class="mx-name">${warn ? `<i class="mx-warn" title="部位がちがうかも">⚠️</i>` : ""}${inBar ? "一体型ハンドルに含む" : off ? "外しています" : esc(p.name)}</span>
      <span class="mx-g">${inBar ? "0 g" : off ? "—" : (+p.g || 0).toLocaleString() + " g"}${diff && dg ? `<em class="${dg < 0 ? "up" : "down"}">${dg < 0 ? "−" : "+"}${Math.abs(dg)}g</em>` : ""}</span>${yenHtml(upCost(k, slotId))}
    </button>`;
  }

  // フレームとフォークは、表ではセット(フレームセット)で1行にする。データ・3Dでは別のまま
  const setName = (n) => (/フレーム/.test(n) ? n.replace(/フレーム(?!セット)/, "フレームセット") : n + " フレームセット");
  function frameSetCell(k, alt) {
    const b = G.builds[k], f = b.parts.frame || { name: "(なし)", g: 0 }, fk = b.parts.fork || { g: 0 };
    const gOf = (p) => (p && p.mounted !== false ? +p.g || 0 : 0);
    const g = gOf(f) + gOf(fk);
    const ob = G.builds[alt ? "current" : k === "current" ? "next" : "current"];
    const og = gOf(ob.parts.frame) + gOf(ob.parts.fork);
    const same = (ob.parts.frame || {}).name === f.name && (ob.parts.fork || {}).name === fk.name && og === g;
    const show = alt || k === "next";
    const dg = g - og;
    const c1 = upCost(k, "frame"), c2 = upCost(k, "fork");
    const cost = c1 || c2 ? { yen: ((c1 && c1.yen) || 0) + ((c2 && c2.yen) || 0), isNew: (!c1 || c1.isNew) && (!c2 || c2.isNew) } : null;
    const sel = cell ? (cell.slot === "frame" || cell.slot === "fork") && cell.k === k : (selected === "frame" || selected === "fork") && G.active === k;
    return `<button class="mx-cell nothumb ${alt ? "mx-alt " + (same ? "same" : "diff") : show && !same ? "diff" : ""} ${sel ? "sel" : ""}" data-cell="frame" data-k="${k}">
      <span class="mx-name">${alt && same ? "(今のまま)" : esc(setName(f.name))}</span>${alt && !same && (ALT_PLANS.find((x) => x.key === k) || {}).frameYear ? `<span class="mx-year">狙う年式: ${esc(ALT_PLANS.find((x) => x.key === k).frameYear)}</span>` : ""}
      <span class="mx-g">${g.toLocaleString()} g${show && dg ? `<em class="${dg < 0 ? "up" : "down"}">${dg < 0 ? "−" : "+"}${Math.abs(dg)}g</em>` : ""}</span>${yenHtml(cost)}
    </button>`;
  }

  // 次にカスタムすべきパーツ: NEW で替える部位のうち、1つだけ替えたときの「総合点の上がり ÷ 値段」がいちばん大きいもの
  // 基本設計: 乗り心地より、速さと軽さを重視する。カスタムの順番は、乗り心地・丈夫さの点を数えない
  const FOCUS = ["weight", "aero", "speed", "climb", "accel"];
  const focusScore = (b) => {
    const v = statsOf(b).v;
    return FOCUS.reduce((a, k) => a + (v[k] ? v[k].bar : 0), 0);
  };
  // カスタムする順番(3つ): 1つ付けたら、それを付けた状態から次を選ぶ(積み上げ)。
  // 選び方は「速さ・軽さの点の上がり ÷ 中古の値段」。候補は NEW で替える部位。3つに足りなければ図鑑から足す
  function pickRank(n = 3) {
    const cur = G.builds.current, nx = G.builds.next;
    if (!cur || !nx) return [];
    const hid = new Set(G.catalogHidden || []);
    // 候補: { slot, apply(t), yen, item? }
    const cands = [];
    for (const sl of Parts.SLOTS) {
      if (sl.id === "fork") continue;
      const ids = sl.id === "frame" ? ["frame", "fork"] : [sl.id];
      if (ids.every((k) => JSON.stringify(cur.parts[k] || {}) === JSON.stringify(nx.parts[k] || {}))) continue;
      cands.push({ slot: sl.id, ids, yen: ids.reduce((a, k) => a + ((upCost("next", k) || {}).yen || 0), 0), apply: (t) => ids.forEach((k) => (t.parts[k] = JSON.parse(JSON.stringify(nx.parts[k])))) });
    }
    // NEW で替える分のあとは、S狙いの構成のパーツから(優先度の高いもの)。図鑑から足すのは、S狙いがないときだけ
    const sb = G.builds.rankS;
    const switchNext = !!sb;
    if (sb)
      for (const sl of Parts.SLOTS) {
        if (sl.id === "fork" || sl.id === "stem" || sl.id === "tubes" || sl.id === "accessories") continue; // ライト・サイコンを外すのはカスタムではない
        // フレームとフォーク、ハンドルとステム、タイヤとチューブ(チューブレス)はセットで替える
        const ids = sl.id === "frame" ? ["frame", "fork"] : sl.id === "handlebar" ? ["handlebar", "stem"] : sl.id === "tires" ? ["tires", "tubes"] : [sl.id];
        if (ids.every((k) => JSON.stringify(nx.parts[k] || {}) === JSON.stringify(sb.parts[k] || {}))) continue;
        const yen = ids.reduce((a, k) => a + ((upCost("rankS", k) || {}).yen || 0), 0);
        if (!yen) continue; // 値段のわからない変更(付けないだけ等)は除く
        cands.push({ slot: sl.id, ids, plan: "rankS", yen, apply: (t) => ids.forEach((k) => (t.parts[k] = JSON.parse(JSON.stringify(sb.parts[k])))) });
      }
    for (const it of switchNext ? [] : Catalog.ITEMS) {
      if (hid.has(it.id) || cands.some((c) => c.slot === it.slot) || Catalog.installed(cur, it) || Catalog.installed(nx, it)) continue;
      cands.push({ slot: it.slot, yen: Catalog.cost(it), item: it, apply: (t) => Catalog.apply(t, it) });
    }
    const out = [];
    let t = JSON.parse(JSON.stringify(cur));
    while (out.length < n) {
      const base = focusScore(t), g0 = bikeGrams(t);
      let best = null;
      for (const c of cands) {
        if (out.some((o) => o.slot === c.slot && !!o.plan === !!c.plan)) continue;
        // NEW で替える分を全部並べてから、図鑑の候補へ
        if ((c.item || c.plan) && cands.some((x) => !x.item && !x.plan && !out.includes(x) && x.ok !== false)) continue;
        const u = JSON.parse(JSON.stringify(t));
        c.apply(u);
        const gain = Math.round(focusScore(u) - base), w = (g0 - bikeGrams(u)) / 1000;
        if (gain <= 0 || w < 0) continue; // 重くなるものは選ばない
        const val = (gain + w * 2) / Math.max(1000, c.yen);
        if (!best || val > best.val) best = { c, u, gain, w, val };
      }
      if (!best) {
        // NEW の分で効果がないものは外して、図鑑の候補へ
        let any = false;
        for (const x of cands) if (!x.item && !x.plan && !out.includes(x) && x.ok !== false) (x.ok = false), (any = true);
        if (any) continue;
        break;
      }
      out.push(Object.assign(best.c, { gain: best.gain, w: best.w }));
      t = best.u;
    }
    return out;
  }
  const nextPick = () => pickRank()[0] || null;
  // ---------- コンポ一式の中身: 部品ごとに「どれを何に替えるか」と互換性 ----------
  // いまの前提: 10速(ST-5700 / RD-5701 / CS-6700)・リムブレーキ(ミニV)・フロントシングル・四角軸BB(BSA 68mm)
  // 重さ・値段は目安(中古の相場の真ん中)。「1gあたりの値段」が安い順に、カスタムの順番を付ける
  const GROUP_RECS = [
    {
      part: "クランク+BB(+チェーンリング)",
      now: "四角軸クランク 780g + 純正BB 300g + Pass Quest 115g",
      to: "SHIMANO 105 FC-5750(コンパクト・クランクだけ使う)+ BB SM-BBR60 + 110BCDのナローワイド歯 1枚",
      dg: -440, yen: 12000,
      ok: ["フレームのBBは BSA 68mm(ネジ式)で、SM-BBR60 が付く", "10速のチェーンでそのまま使える", "外側の歯だけ外して、110BCD(5本腕)のシングル用の歯に替える(110BCDはコンパクトの FC-5750 か ULTEGRA FC-6750。ふつうの53-39T の FC-5700 / FC-6700 は130BCDで、付く歯は38T以上)"],
      warn: ["今の Pass Quest が110BCD用でなければ、歯も買い直し(約¥4,000)", "FC-5700(53-39T)を買うと130BCDなので、110BCDの歯は付かない。中古を選ぶときは型番の「5750」を確かめる", "取り付けはお店で(専用工具が要る)"],
    },
    {
      part: "左のSTIレバー",
      now: "ST-5700(左・変速つき)約245g",
      to: "ドロップハンドル用のブレーキだけのレバー(左)",
      dg: -130, yen: 3000, isNew: true,
      ok: ["フロントシングルなので、左の変速は使っていない", "ミニVはロード用レバーの引きしろで効く(今と同じ)"],
      warn: ["左右でレバーの形が変わる", "右(変速つき)は今のまま"],
    },
    {
      part: "リアディレイラー",
      now: "RD-5701(105)230g",
      to: "RD-6700(ULTEGRA)・SS(ショートケージ)",
      dg: -35, yen: 5000,
      ok: ["同じシマノ10速ロードなので、ST-5700 の右レバーでそのまま変速できる", "ショートケージで 11-28T まで使える"],
      warn: ["軽くなる量は小さい"],
    },
    {
      part: "スプロケット",
      now: "ULTEGRA CS-6700 11-28T 242g",
      to: "今のまま",
      dg: 0, yen: 0, keep: true,
      ok: ["すでにULTEGRA。DURA-ACE(7900)は11-28Tがなく、軽くするには歯の幅を狭める(11-25Tなど)しかない"],
      warn: ["フロントシングルなので、歯の幅を狭めると坂で足りなくなる。今の 11-28T がおすすめ"],
    },
    {
      part: "チェーン",
      now: "KMC 10速 257g",
      to: "今のまま(伸びたら KMC X10SL に)",
      dg: 0, yen: 0, keep: true,
      ok: ["軽いチェーンとの差は約20gで、値段に合わない"],
      warn: [],
    },
    {
      part: "ブレーキ",
      now: "TEKTRO ミニV 前後 300g",
      to: "今のまま",
      dg: 0, yen: 0, keep: true,
      ok: ["フレームはVブレーキ用の台座なので、ロード用のキャリパーは付かない"],
      warn: ["軽いミニVとの差は小さい。シューを良いものにする方が止まりやすくなる"],
    },
  ];
  function groupRecHtml() {
    const list = GROUP_RECS.map((r, i) => Object.assign({ i }, r));
    const act = list.filter((r) => !r.keep && r.dg < 0).sort((a, b) => a.yen / -a.dg - b.yen / -b.dg);
    const RKc = [["mx-pick", "①"], ["mx-pick2", "②"], ["mx-pick3", "③"]];
    const row = (r) => {
      const ri = act.indexOf(r);
      return `<div class="gr-row ${r.keep ? "keep" : ""} ${ri >= 0 && ri < 3 ? RKc[ri][0] : ""}">
        <div class="gr-head">${ri >= 0 && ri < 3 ? `<b class="gr-rank">${RKc[ri][1]}</b>` : ""}<strong>${esc(r.part)}</strong>${r.keep ? `<em class="gr-keep">今のまま</em>` : `<em class="gr-d">${r.dg}g ・ ${r.isNew ? "新品" : "中古"} 約${Catalog.yen(r.yen)} ・ 1gあたり ${Catalog.yen(r.yen / -r.dg)}</em>`}</div>
        <div class="gr-ft"><span>いま</span>${esc(r.now)}</div>
        ${r.keep ? "" : `<div class="gr-ft"><span>替える</span><b>${esc(r.to)}</b></div>`}
        ${r.ok.length ? `<ul class="gr-ok">${r.ok.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
        ${r.warn.length ? `<ul class="gr-warn">${r.warn.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
      </div>`;
    };
    const tot = act.reduce((a, r) => [a[0] + r.dg, a[1] + r.yen], [0, 0]);
    return `<div class="gr">
      <h4>コンポの中身: どこを何に替えるか</h4>
      <p class="muted small">前提: 10速(105/ULTEGRA)・リムブレーキ(ミニV)・フロントシングル・BSA 68mm。重さ・値段は目安。順番は「1g 軽くするのにいくらかかるか」が安い順。</p>
      ${act.map(row).join("")}
      ${list.filter((r) => r.keep).map(row).join("")}
      <p class="gr-tot">①〜③をすべて替えると <b>${tot[0]}g</b>・約 <b>${Catalog.yen(tot[1])}</b></p>
    </div>`;
  }

  // 図鑑の候補のマスを開いたとき: 候補のパーツ(写真・スペック・値段)と「NEWに付ける」
  function candSheet(id) {
    const it = Catalog.byId(id);
    if (!it) return "";
    const kw = mercariKw(it.name);
    const url = (st) => `https://jp.mercari.com/search?keyword=${encodeURIComponent(kw)}&status=${st}`;
    return `<div class="mx-candbox">
      <small>おすすめの候補(図鑑から)</small>
      <div class="mx-now"><span data-prod="${it.id}">${prodImg(it)}</span><div><strong>${esc(it.name)}</strong>
        <small>${it.kind === "swap" ? it.g.toLocaleString() + " g" : "−" + it.deltaG + " g"} ・ ${esc(Catalog.priceText(it))}</small>
        <small class="muted">${esc(it.note || "")}</small></div></div>
      ${(() => {
        const t = JSON.parse(JSON.stringify(G.builds.current));
        Catalog.apply(t, it);
        return pcBox(it.name, G.builds.current, t, bikeGrams(t) - bikeGrams(G.builds.current), Catalog.cost(it), !it.used);
      })()}
      ${it.spec ? `<dl class="g-pc-spec">${it.spec.map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join("")}</dl>` : ""}
      <div class="g-plan-btns"><button class="btn start" data-cat-put="${it.id}" type="button">NEWに付ける</button><a class="btn sub" href="${url("sold_out")}" target="_blank" rel="noopener">メルカリの相場</a></div>
      <p class="muted small">下は、いま NEW に付いているパーツです。</p>
    </div>`;
  }
  // 図鑑からの候補: NEW のマスの代わりに、その候補のパーツ(名前・重さの差・値段)を出す
  function candCell(pk, slotId) {
    const it = pk.item, cur = G.builds.current.parts[slotId] || {};
    const g = it.kind === "swap" ? it.g : Math.max(0, (+cur.g || 0) - it.deltaG);
    const dg = g - (+cur.g || 0);
    const yen = Catalog.cost(it);
    return `<button class="mx-cell nothumb mx-cand diff" data-cell="${slotId}" data-k="next" data-cand="${it.id}">
      <span class="mx-name">${esc(it.kind === "swap" ? it.name : (cur.name || "") + " + " + (it.short || it.name))}</span>
      <span class="mx-g">${g.toLocaleString()} g${dg ? `<em class="${dg < 0 ? "up" : "down"}">${dg < 0 ? "−" : "+"}${Math.abs(dg)}g</em>` : ""}</span>${yenHtml({ yen, isNew: !it.used })}
    </button>`;
  }

  // 小物(バーテープ+ボトルケージ)のマス。重さ・値段は合計、名前は「バーテープ / ケージ」
  function smallCell(k, alt) {
    const b = G.builds[k], t = b.parts.bartape || { name: "(なし)", g: 0 }, c = b.parts.cages || { name: "(なし)", g: 0 };
    const gOf = (p) => (p && p.mounted !== false ? +p.g || 0 : 0);
    const g = gOf(t) + gOf(c);
    const ob = G.builds[alt ? "current" : k === "current" ? "next" : "current"];
    const og = gOf(ob.parts.bartape) + gOf(ob.parts.cages);
    const same = (ob.parts.bartape || {}).name === t.name && (ob.parts.cages || {}).name === c.name && og === g;
    const show = alt || k === "next", dg = g - og;
    const c1 = upCost(k, "bartape"), c2 = upCost(k, "cages");
    const cost = c1 || c2 ? { yen: ((c1 && c1.yen) || 0) + ((c2 && c2.yen) || 0), isNew: (!c1 || c1.isNew) && (!c2 || c2.isNew) } : null;
    const sel = cell ? (cell.slot === "bartape" || cell.slot === "cages") && cell.k === k : false;
    return `<button class="mx-cell nothumb ${alt ? "mx-alt " + (same ? "same" : "diff") : show && !same ? "diff" : ""} ${sel ? "sel" : ""}" data-cell="bartape" data-k="${k}">
      <span class="mx-name">${alt && same ? "(今のまま)" : `${esc(t.name)} / ${esc(c.name)}`}</span>
      <span class="mx-g">${g.toLocaleString()} g${show && dg ? `<em class="${dg < 0 ? "up" : "down"}">${dg < 0 ? "−" : "+"}${Math.abs(dg)}g</em>` : ""}</span>${yenHtml(cost)}
    </button>`;
  }

  // ディスクブレーキのバイクに持っていけるか(リムブレーキの列のマスに印を付ける)
  // 比べる相手は、乗り換えの候補 TCR ADVANCED PRO DISC(第9世代・2021〜2024年・中古)。2026-12 に確かめた形:
  //   ・フォークの軸は OverDrive2(上が1-1/4インチ=31.8mm)。ステムは OD2 用(Contact SL OD2)。細い軸に太いステムはシムで付くが、逆はできない
  //   ・シートポストはD形の専用品(VARIANT)。丸いポストは入らない
  //   ・ホイール GIANT SLR 1 42 DISC はフックレス。チューブで使うふつうのクリンチャーは使えない(ジャイアントの説明)
  //   ・コンポは乗り換えの構成のもの(105 R7020 油圧ディスク 2×11)が付いてくる
  // ok: そのまま / cond: 条件つき / no: 持っていけない
  const DC_TO = "TCR PRO DISC";
  function diskCarry(slot, name) {
    name = name || "";
    const T = DC_TO;
    const integ = /一体型|integrated/i.test(name);
    if (slot === "frame" || slot === "fork") return ["no", "フレームセットごと替わる"];
    if (slot === "wheels") return /DISC|ディスク/i.test(name) ? ["ok", "ディスク用のホイール"] : ["no", `リムブレーキ用で、ディスク車には付かない(ディスク車はローターと12mmの太い軸=スルーアクスル)。チタンQRもディスク車では使えない。${T}にはディスク用のホイール(GIANT SLR 1 42 DISC)が付いてくる`];
    if (slot === "tires") return /TLR|チューブレス|tubeless/i.test(name) ? ["ok", `チューブレス(TLR)のタイヤ。${T}のホイールはフックレスなので、メーカーがフックレス対応としているものを、5bar以下で使う`] : ["cond", `タイヤ自体はブレーキと関係ない。ただ、${T}に付いてくるホイール(GIANT SLR 1 42 DISC)はフックレスで、チューブで使うふつうのクリンチャーは使えない(ジャイアントの説明)。フックのあるディスク用ホイールに替えれば使える`];
    if (slot === "groupset") {
      if (/油圧ディスク|ディスク/.test(name)) return ["ok", "ディスク用のコンポ"];
      const ag = ((G.builds.alt && G.builds.alt.parts.groupset) || {}).name || "105 R7020 油圧ディスク 2×11";
      const sp = (/×(\d+)/.exec(ag) || [])[1] || "11";
      if (/11速/.test(name)) return ["no", `${T}には「${ag}」が付いてくる。リム用のレバーはワイヤーでブレーキを引く物で、油圧のディスクブレーキは引けない。キャリパーも付かない。SRAM の変速機は、シマノのレバーと合わない。${sp === "11" ? "使い回せるとしたら、11速のスプロケットとチェーン" : `スプロケットとチェーンも、${sp}速とは合わない`}`];
      return ["no", `${T}には「${ag}」が付いてくる。リム用のレバーはワイヤーでブレーキを引く物で、油圧のディスクブレーキは引けない。ミニVやキャリパーも付かない。10速の変速機・スプロケット・チェーンは${sp}速のレバーと合わない。使い回せるとしたら24mm軸のクランクくらい(TCRにも付いている)`];
    }
    if (slot === "handlebar" || (slot === "stem" && integ)) {
      if (integ) return ["no", `${T}のフォークの軸は太い OverDrive2(上が31.8mm)。一体型ハンドルのステム部分は、OD2用でなければふつうの28.6mm用で、太い軸は締められない(細い軸に太いステムはシムで付くが、その逆はできない)。TCRにはハンドルとOD2用のステムが付いてくる`];
      return ["ok", `クランプ径31.8mmのハンドルなら、${T}のステム(OD2用)にそのまま付く`];
    }
    if (slot === "stem") {
      if (/OverDrive2|OD2/i.test(name)) return ["ok", `OD2用なので、${T}にもそのまま付く`];
      return ["no", `${T}のフォークの軸は太い OverDrive2(上が31.8mm)なので、ふつうのステム(28.6mm用)は付かない(細い軸に太いステムはシムで付くが、その逆はできない)。TCRにはOD2用のステムが付いてくる`];
    }
    if (slot === "seatpost") {
      if (/シートマスト|TCR|VARIANT/i.test(name)) return ["no", "このフレーム専用の形なので、ほかのフレームには使えない"];
      return ["no", `${T}のシートポストはD形の専用品(VARIANT)なので、丸いポストは入らない(TCRには付いてくる)。丸いポストのディスク車なら、太さが合えば使える`];
    }
    return ["ok", "ブレーキと関係ないので、そのまま使える"];
  }
  const DC_LBL = { ok: "ディスク◎", cond: "ディスク△", no: "ディスク×" };
  const isRimBuild = (k) => !/ディスク|DISC/i.test(((G.builds[k].parts.groupset || {}).name || "") + ((G.builds[k].parts.frame || {}).name || ""));
  // ×と△の理由を、マスを押さなくても読めるように並べる(NEW と装着済み。同じ理由はまとめる。フレームとフォークは省く)
  let dcListOpen = true;
  document.addEventListener("toggle", (e) => e.target && e.target.id === "mx-dc-list" && (dcListOpen = e.target.open), true);
  function dcReasonsHtml() {
    const groups = new Map();
    for (const k of ["next", "current"]) {
      const b = G.builds[k];
      if (!b || !isRimBuild(k)) continue;
      for (const { id: sl } of Parts.SLOTS) {
        const p = b.parts[sl];
        if (sl === "frame" || sl === "fork" || !p || p.mounted === false) continue;
        if (sl === "stem" && (barIntegrated(b) || /一体型/.test(p.name || ""))) continue; // ハンドルの行にまとめる
        const [c, why] = diskCarry(sl, p.name);
        if (c === "ok") continue;
        const key = sl + "|" + why;
        const g = groups.get(key) || { sl, c, why, names: [], integ: /一体型/.test(p.name || "") };
        if (!g.names.includes(p.name)) g.names.push(p.name);
        groups.set(key, g);
      }
    }
    if (!groups.size) return "";
    const order = Parts.SLOTS.map((s) => s.id);
    const li = [...groups.values()]
      .sort((a, b) => order.indexOf(a.sl) - order.indexOf(b.sl))
      .map((g) => `<li><i class="mx-dc ${g.c}">${DC_LBL[g.c]}</i><div><b>${esc(Parts.slotName(g.sl))}${g.sl === "handlebar" && g.integ ? "・ステム" : ""}</b> <small>${esc(g.names.join(" / "))}</small><p>${esc(g.why)}</p></div></li>`)
      .join("");
    return `<details class="mx-dc-list" id="mx-dc-list" ${dcListOpen ? "open" : ""}><summary>ディスク×・△の理由(${groups.size}件・乗り換え候補の ${DC_TO} へ)</summary><ul>${li}</ul></details>`;
  }
  function matrixHtml() {
    const html = matrixHtml0();
    return html.replace(/<button class="(mx-cell[^"]*)"([^>]*)>([\s\S]*?)<\/button>/g, (all, cls, attrs, body) => {
      const sl = (/data-cell="(\w+)"/.exec(attrs) || [])[1], k = (/data-k="(\w+)"/.exec(attrs) || [])[1];
      if (!sl || !k || !G.builds[k] || !isRimBuild(k) || /\bsame\b/.test(cls)) return all;
      const cand = (/data-cand="([^"]+)"/.exec(attrs) || [])[1];
      const it = cand && Catalog.byId(cand);
      const name = it ? it.name : (G.builds[k].parts[sl] || {}).name;
      const [c, why] = diskCarry(sl, name);
      return `<button class="${cls} has-dc"${attrs}>${body}<i class="mx-dc ${c}" title="${esc(why)}">${DC_LBL[c]}</i></button>`;
    }).replace('<p class="muted small">値段は中古の想定', () => `<p class="muted small mx-dc-legend">リムブレーキの列の印(乗り換え候補の ${DC_TO} に持っていけるか): <i class="mx-dc ok">ディスク◎</i> そのまま持っていける <i class="mx-dc cond">ディスク△</i> 条件つき <i class="mx-dc no">ディスク×</i> 持っていけない</p>\n        ${dcReasonsHtml()}\n        <p class="muted small">値段は中古の想定`);
  }
  function matrixHtml0() {
    const kg = (k) => kgTxt(bikeGrams(G.builds[k]) / 1000);
    const alts = altKeys();
    const ranks = pickRank();
    // 「装着済み」の列をたたんでいる間は、その列のマスを出さず、細い帯(押すと開く)を1本だけ置く
    const fold = !mxCurOpen, cur = (html) => (fold ? "" : html);
    const rowsN = Parts.SLOTS.filter((sl) => sl.id !== "fork" && sl.id !== "cages").length + 2; // 見出しの行 + 部位の行 + 追加費用の行
    // S狙いの列で、順番に入ったマス
    const sMark = (slotId, html) => {
      const i = ranks.findIndex((x) => x.plan === "rankS" && (x.slot === slotId || (slotId === "frame" && x.slot === "fork")));
      if (i < 0) return html;
      return html.replace('class="mx-cell', `class="mx-cell mx-pick ${RK[i][0]}`).replace("</button>", `<i class="mx-pick-tag" title="NEWのあとは、S-WORKS Aethos(ランクS)構成のパーツから">${RK[i][1]}</i></button>`);
    };
    const RK = [["mx-pick", "① 次にカスタム"], ["mx-pick2", "② その次"], ["mx-pick3", "③ その次の次"]];
    // 乗り換えプランの列(見るだけ。装着済みとの重さの差を出す)
    const altCell = (slotId, k) => {
      const p = G.builds[k].parts[slotId] || { name: "(なし)", g: 0 };
      const o = G.builds.current.parts[slotId] || {};
      const same = o.name === p.name && o.g === p.g;
      const dg = (p.mounted === false ? 0 : +p.g || 0) - (o.mounted === false ? 0 : +o.g || 0);
      return `<button class="mx-cell nothumb mx-alt ${same ? "same" : "diff"} ${cell && cell.slot === slotId && cell.k === k ? "sel" : ""}" data-cell="${slotId}" data-k="${k}"><span class="mx-name">${same ? "(今のまま)" : esc(p.name)}</span><span class="mx-g">${(+p.g || 0).toLocaleString()} g${dg ? `<em class="${dg < 0 ? "up" : "down"}">${dg < 0 ? "−" : "+"}${Math.abs(dg)}g</em>` : ""}</span>${yenHtml(upCost(k, slotId))}</button>`;
    };
    return `
      <section class="card g-mx">
        <h2>アセンブル表</h2>
        <p class="muted small">マスをタップすると、その部位を付け替えられます(付けていないマイパーツやおすすめから選べます)。</p>
        <div class="mx-scroll"><div class="mx-grid ${alts.length ? "has-alt" : ""} ${fold ? "cur-fold" : ""}" style="--alt:${alts.length}">
          ${(() => {
            // 列の上に、リムブレーキ / ディスクブレーキの区分(続いている列をまとめる)
            const cols = ["current", "next", ...alts];
            const kind = (k) => (/ディスク|DISC/i.test(((G.builds[k].parts.groupset || {}).name || "") + ((G.builds[k].parts.frame || {}).name || "")) ? "disc" : "rim");
            const groups = [];
            for (const k of cols) {
              const t = kind(k), last = groups[groups.length - 1];
              if (last && last.t === t) last.n++;
              else groups.push({ t, n: 1 });
            }
            return `<span class="mx-corner"></span>` + groups.map((g) => `<span class="mx-brake ${g.t}" style="grid-column: span ${g.n}">${g.t === "disc" ? "ディスクブレーキ" : "リムブレーキ"}</span>`).join("");
          })()}
          <span class="mx-corner"></span>
          ${
            fold
              ? `<button type="button" class="mx-fold ${G.active === "current" ? "on" : ""}" data-mx-fold="1" aria-expanded="false" title="「装着済み」の列を開く" style="grid-column: 2; grid-row: 2 / span ${rowsN}"><b>${[..."装着済み"].map((c) => `<span>${c}</span>`).join("")}</b><small>${kg("current")}</small><i><span>▸</span><span>開</span><span>く</span></i></button>`
              : `<span class="mx-col ${G.active === "current" ? "on" : ""}">装着済み<small>${kg("current")}</small><button type="button" class="mx-fold-x" data-mx-fold="0" aria-expanded="true" title="「装着済み」の列をたたむ">◂ たたむ</button></span>`
          }
          <span class="mx-col ${G.active === "next" ? "on" : ""}">NEW<small>${kg("next")}</small></span>
          ${alts.map((k) => {
            const pl = ALT_PLANS.find((x) => x.key === k);
            return `<span class="mx-col mx-alt ${G.active === k ? "on" : ""} ">${pl.aim ? `<em class="mx-rank r${pl.aim}">ランク${pl.aim}</em>` : ""}${esc(pl.short)}<small>${kg(k)}</small></span>`;
          }).join("")}
          ${Parts.SLOTS.filter((sl) => sl.id !== "fork" && sl.id !== "cages")
            .map((sl) => {
              // バーテープとボトルケージは「小物」として1行にまとめる(データと3Dでは別のまま)
              if (sl.id === "bartape") {
                const ri2 = ranks.findIndex((x) => !x.plan && (x.slot === "bartape" || x.slot === "cages"));
                let nc = smallCell("next");
                if (ri2 >= 0) nc = nc.replace('class="mx-cell', `class="mx-cell mx-pick ${RK[ri2][0]}`).replace("</button>", `<i class="mx-pick-tag">${RK[ri2][1]}</i></button>`);
                const si = ranks.findIndex((x) => x.plan === "rankS" && (x.slot === "bartape" || x.slot === "cages"));
                return `<span class="mx-slot">${sl.icon}<small>小物</small></span>${cur(smallCell("current"))}${nc}${alts
                  .map((k) => {
                    const c = smallCell(k, true);
                    return k === "rankS" && si >= 0 ? c.replace('class="mx-cell', `class="mx-cell mx-pick ${RK[si][0]}`).replace("</button>", `<i class="mx-pick-tag">${RK[si][1]}</i></button>`) : c;
                  })
                  .join("")}`;
              }
              const nextCell = sl.id === "frame" ? frameSetCell("next") : cellHtml(sl.id, "next");
              // 次にカスタムすべき部位は、NEW のマスを赤で囲む
              // 次にカスタムすべき順: 1番=赤、2番=ピンク、3番=黄色の枠
              const ri = ranks.findIndex((x) => !x.plan && (x.slot === sl.id || (sl.id === "frame" && x.slot === "fork")));
              const pk = ranks[ri];
              const base = pk && pk.item ? candCell(pk, sl.id) : nextCell;
              const mark = pk
                ? base
                    .replace('class="mx-cell', `class="mx-cell mx-pick ${RK[ri][0]}`)
                    .replace("</button>", `<i class="mx-pick-tag" title="カスタムする順番(1つ付けたら、その状態から次を選ぶ)">${RK[ri][1]}${pk.item ? "(図鑑の候補)" : ""}</i></button>`)
                : nextCell;
              return sl.id === "frame"
                ? `<span class="mx-slot">${sl.icon}<small>フレームセット</small></span>${cur(frameSetCell("current"))}${mark}${alts.map((k) => (k === "rankS" ? sMark("frame", frameSetCell(k, true)) : frameSetCell(k, true))).join("")}`
                : `<span class="mx-slot">${sl.icon}<small>${sl.name}</small></span>${cur(cellHtml(sl.id, "current"))}${mark}${alts.map((k) => (k === "rankS" ? sMark(sl.id, altCell(sl.id, k)) : altCell(sl.id, k))).join("")}`;
            })
            .join("")}
          <span class="mx-slot mx-sum-l">💴<small>追加費用</small></span>
          ${cur('<div class="mx-cell nothumb mx-sum"><span class="mx-name">—</span></div>')}
          ${["next", ...alts].map((k) => `<div class="mx-cell nothumb mx-sum ${k === "next" ? "" : "mx-alt"} ${G.active === k ? "on" : ""}"><span class="mx-name">${Catalog.yen(upTotal(k))}</span><span class="mx-g">装着済みから替える分</span></div>`).join("")}
        </div></div>
        <p class="muted small">値段は中古の想定(タイヤなどの消耗品は新品)。工賃は入っていません。</p>
        ${alts.length ? `<p class="muted small mx-alt-note">← 横にスライドすると、乗り換え・ランクの列も見られます</p>` : ""}
      </section>`;
  }

  // 乗り換え・ランク構成のパーツのスペック(パーツ名 → [項目, 中身])。年式で変わるものは目安
  const PLAN_SPEC = {
    "TREK ÉMONDA SLR フレーム(リムブレーキ・カーボン)": [["素材", "カーボン(OCLV 700・最上位)"], ["重さ", "公称 640g(56cm・H1・薄い塗装)。持ち主の実測の例は 680〜708g"], ["ブレーキ", "リムブレーキ(ダイレクトマウント)"], ["BB", "BB90(ベアリングを直接圧入)"], ["タイヤ", "28mm まで"]],
    "ÉMONDA SLR フォーク(リムブレーキ・カーボン)": [["素材", "フルカーボン"], ["重さ", "公称 313g"], ["コラム", "上 1-1/8・下 1.5(ふつうのステムが付く)"]],
    "シートマストキャップ(Bontrager カーボン 135mm・フレームセットに付属)": [["種類", "フレームのマストにかぶせるキャップ式(切らずに高さを変えられる)"], ["重さ", "公称 130g(135mm)"]],
    "SRAM RED 22(右シフター・RD・クランク)+11速カセット+ダイレクトマウントのキャリパー+左ブレーキレバー+フロントシングル": [["変速", "機械式 1×11速(フロントシングル)"], ["重さの内訳(目安)", "右シフター140g・左レバー140g・RD 145g・クランク(歯1枚)575g・BB 60g・キャリパー前後 300g・カセット200g・チェーン250g・ワイヤー120g"], ["ブレーキ", "ダイレクトマウントのキャリパー(BR-R9110 など)"]],
    "GIANT TCR ADVANCED PRO DISC フレーム(カーボン)": [["素材", "カーボン(Advanced グレード)"], ["ブレーキ", "油圧ディスク(フラットマウント)"], ["車軸", "12mmスルーアクスル"]],
    "TCR ADVANCED PRO DISC フォーク(カーボン)": [["素材", "フルカーボン"], ["車軸", "12mmスルーアクスル"]],
    "GIANT SLR 1 42 DISC(カーボン)": [["リムの高さ", "42mm カーボン"], ["タイヤ", "チューブレス対応(フックレス)"], ["ブレーキ", "ディスク"]],
    "105 R7020 油圧ディスク 2×11": [["変速", "機械式 2×11速"], ["ブレーキ", "油圧ディスク"]],
    "GIANT TCR ADVANCED SL DISC フレーム(カーボン)": [["素材", "カーボン(Advanced SL グレード・最上位)"], ["ブレーキ", "油圧ディスク(フラットマウント)"], ["車軸", "12mmスルーアクスル"]],
    "TCR ADVANCED SL DISC フォーク(カーボン)": [["素材", "フルカーボン(最上位グレード)"], ["車軸", "12mmスルーアクスル"]],
    "CADEX 42 DISC(カーボン)": [["リムの高さ", "42mm カーボン"], ["スポーク", "カーボン"], ["タイヤ", "チューブレス対応(フックレス)"]],
    "ULTEGRA Di2 R8170 油圧ディスク 2×12": [["変速", "電動(Di2) 2×12速"], ["ブレーキ", "油圧ディスク"]],
    "DURA-ACE Di2 R9270 油圧ディスク 2×12": [["変速", "電動(Di2) 2×12速・シマノ最上位"], ["ブレーキ", "油圧ディスク"]],
    "S-WORKS Aethos フレーム(カーボン)": [["素材", "カーボン(FACT 12r)"], ["特徴", "丸パイプの超軽量フレーム。乗り心地がやわらかい"], ["ブレーキ", "油圧ディスク"]],
    "S-WORKS Aethos フォーク(カーボン)": [["素材", "フルカーボン"], ["車軸", "12mmスルーアクスル"]],
    "Lightweight Obermayer EVO(カーボン 48mm)": [["リムの高さ", "48mm カーボン"], ["スポーク", "カーボン(リムと一体)"], ["タイヤ", "チューブレス対応"]],
    "Panaracer AGILEST DURO TLR 28C チューブレス ×2": [["太さ", "28C"], ["種類", "チューブレスレディ(シーラントを入れて使う)"], ["特徴", "パンクに強い。空気圧を下げられて乗り心地が良い"]],
    "RITCHEY WCS Carbon Link FlexLogic": [["太さ", "27.2mm"], ["特徴", "しなるカーボンで振動を減らす(腰にやさしい)"]],
    "カーボン 一体型エアロハンドル": [["種類", "ハンドルとステムが一体"], ["素材", "カーボン"]],
  };
  // カスタムのメリット・デメリット(名前に含まれる言葉で引く)。[言葉, メリット, デメリット]
  const PROS_CONS = [
    [/WH-9000-C24|C24/, "外周が軽く、信号からの加速と登りが楽になる。カーボン補強でアルミのブレーキ面(ミニVでも安心)", "リムブレーキ専用で、ディスクの乗り換え先には持っていけない。11速用(10速はスペーサーで付く)"],
    [/FC-5700|105クランク/, "中空で軽く、踏んだときのたわみが減る。中古が安い", "BBも替える必要がある(SM-BBR60)。取り付けはお店で"],
    [/チタンQR|チタン クイック/, "安く手軽に軽くなる", "効果は小さい(−70g)。締めすぎに注意"],
    [/DURO TLR|チューブレス ×2/, "パンクに強く、低い空気圧で乗り心地が良い。チューブがないぶん転がりも軽い", "タイヤのはめ外しが固い。シーラントの補充(半年ごと)が必要。重くなる"],
    [/シーラント/, "小さな穴なら走りながらふさがる", "半年ごとに補充が必要。チューブレス対応のタイヤ・リムが前提"],
    [/AGILEST 25/, "軽く、よく転がる。軽さとパンクへの強さのバランスがよい", "AGXERO や DURO ほどはパンクに強くない"],
    [/TPU|PURPLE LITE/, "ブチルより軽く、転がりも軽い", "パッチ修理は専用品が必要。値段が高め"],
    [/DURA-ACE 7900/, "10速の最上位で、軽くて変速も軽い。今の10速の部品(スプロケ・チェーン)をそのまま使える", "古い世代なので中古だけ。状態の良いものを探す手間がある"],
    [/AGXERO/, "AGILEST の転がりの軽さとグリップのまま、パンクと減りに強くした新しい上位モデル(2026年)", "AGILEST より少し重い(25Cで1本約30g)"],
    [/Di2/, "軽い力で確実に変速。調整がほぼいらない", "充電が必要。高い。乗り換え先のフレーム前提"],
    [/油圧ディスク/, "雨でもよく効き、軽い力で止まれる", "このフレーム(リムブレーキ)には付かない。乗り換え前提。整備代が少し高い"],
    [/Aethos/, "超軽量で、乗り心地もしなやか。登りに強い", "とても高い。空気抵抗は普通の丸パイプ"],
    [/ÉMONDA SLR フレーム/, "リムブレーキの量産フレームでは最軽量級(公称640g)。シートマストはキャップ式で、切らずにサドルの高さを合わせられる。コラムは上が 1-1/8 で、ふつうのステムや今のハンドルが付く", "ブレーキはダイレクトマウント専用で、ふつうのキャリパー(BR-7900 など)は付かない。BB90 は、ベアリングの入る穴がすり減ることがある(買う前に、ガタと異音がないか確認)。中古の数は TCR より少ない"],
    [/シートマストキャップ/, "キャップをずらして高さを変えられる(長さは 135mm と 175mm)", "専用品。フレームセットに付いていない出品もあるので確認"],
    [/SRAM RED 22/, "機械式でいちばん軽い部類のコンポ。11速になり、ギアの間が細かくなる", "シマノとワイヤーを引く量がちがうので、シフターとリアディレイラーは SRAM でそろえる。今の10速のスプロケット・チェーンは使えない(11速に替える)。クランクを歯1枚にするには、取り付け穴の合う歯が要る"],
    [/リムブレーキ・カーボン・シートマスト/, "最上位のカーボンで軽く、踏んだ力が逃げない。リム用のホイール(C24)がそのまま使える", "シートマスト一体(ISP)で、前の持ち主の長さに切ってある。自分のサドル高に届くか必ず確認。コラムは OverDrive2(上が1-1/4)で、今の一体型ハンドルは付かない。BBは圧入(BB86)なので、クランクは24mm軸(ホローテックII)が必要"],
    [/リムブレーキ・カーボン/, "最上位のカーボンで軽く、踏んだ力が逃げない", "年式が古めなので、傷・ひびの確認が大事"],
    [/BR-7900/, "ロード用のキャリパーで、軽くてよく効く", "R3(ミニV)には付かない。フレームを替えるとき用"],
    [/TCR ADVANCED SL/, "最上位のカーボンで軽く、踏んだ力が逃げない", "高い。コンポ・ホイールも一式ディスク用に替える乗り換えになる"],
    [/TCR ADVANCED PRO/, "軽くて硬いカーボン。ディスクで雨でも止まれる", "コンポ・ホイールも一式ディスク用に替える乗り換えになる"],
    [/Lightweight/, "最軽量クラスのホイール", "非常に高い。壊れたときの修理が難しい"],
    [/CADEX/, "軽く、空気抵抗も小さい。カーボンスポーク", "ディスク専用。フックレスなので使えるタイヤと空気圧に制限"],
    [/SLR 1 42/, "カーボンで軽く、空気抵抗も小さい", "ディスク専用"],
    [/VARIANT/, "専用の形(D型)でしなって、振動を逃がす", "専用品なので、ほかのフレームには使えない。少し重い"],
    [/FlexLogic/, "しなって振動を減らす(腰にやさしい)", "少し重い"],
    [/SL 専用 シートポスト/, "乗り換えのフレームに合わせた専用品", "専用品なので使い回せない"],
    [/ステム/, "長さ・角度を替えてポジションを細かく合わせられる。交換も安い", "一体型ハンドルより少し重い"],
    [/一体型エアロ/, "空気抵抗が小さく、見た目がすっきり", "ポジション(長さ・角度)の調整がしにくい。高い"],
    [/CONTACT SL|CONTACT SLR/, "軽いアルミ/カーボンの純正品", "形は純正の標準"],
    [/Power (Expert|Comp)/, "ショートノーズで、前傾しても股と腰が楽", "形の好みが分かれる。重くなる"],
    [/SPD-SL/, "足が固定されて、踏む力が逃げない。引き足も使え、高回転・ダンシングが安定する。踏み面が広く、長い距離で足裏が楽", "専用の靴(約1〜2万円)が要り、歩きにくい(クリートが出っ張る)。止まるときに外す慣れが必要。今のMicroHERO(185g)より重い"],
    [/SPD・両面|SPD\(両面/, "足が固定されて、引き足も使える。靴のクリートが引っ込んでいて歩ける(通勤・寄り道向き)。両面なので、はめやすい", "専用の靴が要る。踏み面が小さく、SPD-SLより力が少し逃げる。今のMicroHERO(185g)より重い"],
    [/PD-ME700|片面フラット/, "片面がフラットで、ふだんの靴でも乗れる", "重い"],
    [/厚手バーテープ/, "手のしびれ・疲れを減らす", "少し重い"],
    [/バーテープ\(新品/, "新品で握り心地が戻る", "少し重くなることも"],
    [/予備タイヤ/, "乗り換え車に付いているタイヤ", "前後でタイヤがそろっていない"],
    [/カーボンケージ/, "軽い", "ボトルの保持が少し弱いものも"],
  ];
  // 当てはまるものを全部(C24 + チタンQR のように2つ付けたときも)
  function prosCons(name) {
    const hit = PROS_CONS.filter(([re]) => re.test(name));
    return { pro: hit.map((h) => h[1]).join(" / "), con: hit.map((h) => h[2]).join(" / ") };
  }
  // メリット・デメリットの枠: 説明 + 上がる点・下がる点 + 重さ・値段
  // 点の名前(どれも「上がる=良くなる」の向きで)
  const PC_NAME = { weight: "軽さ", aero: "空力", speed: "平地の速さ", climb: "登り", accel: "加速", comfort: "乗り心地", durability: "丈夫さ" };
  function pcBox(name, before, after, dg, yen, isNew) {
    const a = statsOf(before).v, b = statsOf(after).v;
    const diff = Stats.ROWS.map((r) => [r, a[r.k] && b[r.k] ? Math.round(b[r.k].bar - a[r.k].bar) : 0]).filter(([, d]) => Math.abs(d) >= 1);
    const ups = diff.filter(([, d]) => d > 0).map(([r, d]) => `${PC_NAME[r.k]}の点 +${d}`), downs = diff.filter(([, d]) => d < 0).map(([r, d]) => `${PC_NAME[r.k]}の点 ${d}`);
    const t = prosCons(name);
    const pros = [t.pro, dg < 0 ? `${Math.abs(dg)}g 軽くなる` : "", ups.join(" ・ ")].filter(Boolean);
    const cons = [t.con, dg > 0 ? `${dg}g 重くなる` : "", downs.join(" ・ "), yen ? `${Catalog.yen(yen)}かかる(${isNew ? "新品" : "中古の想定"})` : ""].filter(Boolean);
    return `<div class="mx-pc"><div class="mx-pc-pro"><small>メリット</small>${pros.length ? pros.map((x) => `<p>${esc(x)}</p>`).join("") : "<p>とくになし</p>"}</div><div class="mx-pc-con"><small>デメリット</small>${cons.length ? cons.map((x) => `<p>${esc(x)}</p>`).join("") : "<p>とくになし</p>"}</div></div>`;
  }
  const mercariKw = (name) =>
    String(name || "")
      .replace(/[((][^))]*[))]/g, " ")
      .replace(/[×x]\s*\d+/g, " ")
      .split(/\s\+\s/)[0]
      .replace(/前後|チューブレス\s*$/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  // マスを開いたときに出す: そのパーツのスペックと、メルカリの相場を見に行くボタン
  // フレームの画面に、セットのフォークを出す(フォークだけ替えたいときは、ここから開く)
  function forkInSet(k) {
    const fk = G.builds[k].parts.fork;
    if (!fk) return "";
    return `<div class="mx-forkset"><small>セットのフォーク</small><span>${esc(fk.name)}</span><b>${(+fk.g || 0).toLocaleString()} g</b><button class="link" type="button" data-cell="fork" data-k="${k}">フォークだけ替える</button></div>`;
  }
  function partInfoHtml(k, slot) {
    const p = G.builds[k].parts[slot];
    if (!p || !p.name) return "";
    const it = p.shop && p.shop.id ? Catalog.byId(p.shop.id) : null;
    const lib = p.libId ? libItem(p.libId) : null;
    const rows = [["重さ", (+p.g || 0).toLocaleString() + " g"]];
    const o = G.builds.current.parts[slot] || {};
    const dg = (+p.g || 0) - (o.mounted === false ? 0 : +o.g || 0);
    if (k !== "current" && dg) rows.push(["装着済みとの差", (dg < 0 ? "−" : "+") + Math.abs(dg) + " g"]);
    // 替えるパーツなら、メリット・デメリット
    let merit = "";
    const o2 = G.builds.current.parts[slot] || {};
    if (k !== "current" && (o2.name !== p.name || o2.g !== p.g)) {
      const t = JSON.parse(JSON.stringify(G.builds.current));
      const ids = slot === "frame" || slot === "fork" ? ["frame", "fork"] : [slot];
      for (const id of ids) t.parts[id] = JSON.parse(JSON.stringify(G.builds[k].parts[id]));
      merit = pcBox(p.name + " " + (p.shopDeltas || []).map((d) => (Catalog.byId(d) || {}).name || "").join(" "), G.builds.current, t, dg, (upCost(k, slot) || {}).yen || 0, (upCost(k, slot) || {}).isNew);
    }
    for (const r of (it && it.spec) || PLAN_SPEC[p.name] || []) rows.push(r);
    const plY = (ALT_PLANS.find((x) => x.key === k) || {}).frameYear;
    if (plY && (slot === "frame" || slot === "fork")) rows.push(["狙う年式", plY]);
    if (lib) for (const t of specSummary(lib).split("・").map((x) => x.trim()).filter(Boolean)) rows.push(["仕様", t]);
    const c = upCost(k, slot);
    if (c) rows.push([c.isNew ? "値段(新品の想定)" : "値段(中古の想定)", Catalog.yen(c.yen)]);
    else if (it) rows.push(["値段", Catalog.priceText(it)]);
    const kw = mercariKw(lib ? Library.displayName(lib) : p.name);
    const url = (st) => `https://jp.mercari.com/search?keyword=${encodeURIComponent(kw)}&status=${st}`;
    return `<div class="mx-info">
      ${merit}
      <dl class="g-pc-spec">${rows.map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join("")}</dl>
      ${kw.length >= 3 ? `<div class="g-plan-btns"><a class="btn sub" href="${url("sold_out")}" target="_blank" rel="noopener">メルカリの相場(売り切れ)</a><a class="btn sub" href="${url("on_sale")}" target="_blank" rel="noopener">メルカリで販売中</a></div><small class="muted">検索ワード: ${esc(kw)}</small>` : ""}
    </div>`;
  }

  // 図鑑のパーツが、その構成(k)に付くか。付かないときは、その理由(付くなら "")
  function fitsPlan(it, k) {
    const P = (G.builds[k] || {}).parts || {}, nm = (sl) => (P[sl] || {}).name || "";
    const disc = /ディスク|DISC/i.test(nm("groupset") + nm("frame"));
    if (it.slot === "wheels" && it.kind === "swap" && disc) return "ディスクブレーキのバイクなので、リムブレーキ用のホイールは付きません(軸とブレーキの形がちがう)";
    if (it.id === "a-ti-qr" && disc) return "ディスク車は太い軸(スルーアクスル)なので、クイックリリースは使えません";
    if (it.slot === "tires" && /フックレス/.test(nm("wheels"))) return "フックレスのリムなので、メーカーの対応表にあるチューブレスタイヤだけが使えます(ここのクリンチャーは付けられません)";
    if (it.slot === "tubes" && /チューブレス|TLR/i.test(nm("tires"))) return "チューブレスのタイヤなので、チューブは使いません";
    if (it.slot === "seatpost" && /シートマスト|TCR|PROPEL|VARIANT/i.test(nm("frame") + nm("seatpost"))) return "このフレームは専用のシートポスト(またはシートマスト)なので、丸いポストは入りません";
    if (it.slot === "groupset" && k !== "current" && k !== "next") return "いまのバイク(10速・四角軸のクランク)用のパーツです。この構成のコンポには使いません";
    return "";
  }
  // マスを開いたとき: その部位の「ほかのおすすめ」(図鑑のモデル)を並べて、その場で入れ替えられるようにする。
  // 重さ・値段は、いまそのマスに入っているパーツとの差で出す。付かないものは、ボタンを出さずに理由を書く
  function altRecHtml(k, slot) {
    const hid = new Set(G.catalogHidden || []);
    const all = Catalog.forSlot(slot).filter((it) => !hid.has(it.id));
    if (!all.length) return "";
    const b = G.builds[k], p = b.parts[slot] || {};
    const curG = p.mounted === false ? 0 : +p.g || 0;
    const curYen = (upCost(k, slot) || {}).yen || 0;
    const carried = (p.shopDeltas || []).map((d) => Catalog.byId(d)).filter((d) => d && d.carry && d.slot === slot).reduce((a2, d) => a2 + Catalog.cost(d), 0);
    const bad = all.map((it) => fitsPlan(it, k));
    if (bad.every(Boolean)) return `<p class="g-sub">ほかのおすすめ</p><p class="muted small">${esc(bad[0])}。</p>`;
    // 軽い順(まるごと替えるもの → 足す小物)。いま付いているものは先頭に
    const list = all
      .map((it, i) => {
        const t = JSON.parse(JSON.stringify(b));
        Catalog.apply(t, it);
        const g = t.parts[slot].mounted === false ? 0 : +t.parts[slot].g || 0;
        // 乗り換えプランのパーツは名前だけで入っている(「WH-9000-C24-CL + チタンQR」など)ので、名前でも「付いている」と見る
        const on = Catalog.installed(b, it) || (it.kind === "swap" ? (p.name || "").startsWith(it.name) : !!(it.short && (p.name || "").includes(it.short)));
        return { it, why: bad[i], on, g, dg: g - curG };
      })
      .sort((x, y) => (y.on ? 1 : 0) - (x.on ? 1 : 0) || (x.it.kind === "swap" ? 0 : 1) - (y.it.kind === "swap" ? 0 : 1) || x.g - y.g);
    const who = k === "current" ? "装着済み" : k === "next" ? "NEW" : (ALT_PLANS.find((x) => x.key === k) || {}).chip || "";
    return `<p class="g-sub">ほかのおすすめ(この部位に付くモデル)</p>
      <p class="muted small">押すと、${esc(who)} のこのマスを入れ替えます。重さと値段の差は、いま入っているパーツとの差です。</p>
      <div class="mx-recs">${list
        .map(({ it, why, on, dg }) => {
          // 値段の差: 替えたあと(そのモデル + 付けたままにする小物)と、いまのマスの想定の値段の差
          const dy = it.kind === "swap" && curYen ? Catalog.cost(it) + carried - curYen : 0;
          const dgTxt = on ? "" : it.kind === "swap" ? (dg ? `<em class="${dg < 0 ? "up" : "down"}">${dg < 0 ? "−" : "+"}${Math.abs(dg).toLocaleString()}g</em>` : `<em>同じ重さ</em>`) : it.deltaG ? `<em class="up">−${it.deltaG}g</em>` : "";
          const dyTxt = !on && Math.abs(dy) >= 1000 ? `<em class="${dy < 0 ? "up" : "down"}">${dy < 0 ? "約" + Catalog.yen(-dy) + " 安い" : "約" + Catalog.yen(dy) + " 高い"}</em>` : "";
          return `<div class="g-cat-row mx-rec-row ${on ? "on" : ""} ${why ? "ng" : ""}"><span data-prod="${it.id}">${prodImg(it)}</span><div class="g-cat-txt"><strong>${esc(it.name)}</strong>
            <small>${it.kind === "swap" ? it.g.toLocaleString() + "g" : "足す小物"} ${dgTxt} ・ ${esc(Catalog.priceText(it))} ${dyTxt}</small>
            <small class="muted">${esc(why ? "付きません: " + why : it.note || "")}</small></div>
            ${on ? `<span class="g-tag">いま付いています</span>` : why ? "" : `<button class="btn start" data-cat-put="${it.id}" type="button">${it.kind === "swap" ? "これに替える" : "足す"}</button>`}</div>`;
        })
        .join("")}</div>
      <p class="muted small">重さは公称値などの目安。中古の値段は落札・出品の例からの目安で、状態で大きく変わります(写真を押すと、メルカリで探せます)。</p>`;
  }

  // マスを開いたときの下からの画面: いま付いているパーツ・付け替えの候補・細かい数値
  function sheetHtml() {
    const { slot, k } = cell;
    const sl = Parts.SLOTS.find((x) => x.id === slot);
    const b = G.builds[k];
    const p = b.parts[slot] || { name: "(なし)", g: 0 };
    const inBar = slot === "stem" && barIntegrated(b);
    const off = !inBar && p.mounted === false;
    const it = p.libId ? libItem(p.libId) : null;
    const inComps = new Set((p.components || []).map((c) => c.libId).filter(Boolean));
    const others = G.library.filter((x) => x.slot === slot && x.id !== p.libId && !inComps.has(x.id));
    const multi = Library.MULTI.includes(slot) && !off;
    const sided = Library.SIDE_SLOTS.includes(slot);
    const comps = p.components && p.components.length > 1 ? p.components : null;
    const wrong = inBar ? [] : misfits(slot, p);
    return `
      <div class="mx-sheet" id="mxsheet">
        <div class="mx-panel">
          <div class="mx-top"><strong>${sl.icon} ${sl.name} <small>・ ${k === "current" ? "装着済み" : k === "next" ? "NEW" : esc((ALT_PLANS.find((x) => x.key === k) || {}).chip || "")}</small></strong><button class="mx-x" data-cell-close aria-label="閉じる">×</button></div>
          ${(() => {
            // ディスクのバイクに持っていけるか(リムブレーキの構成のとき)
            if (/ディスク|DISC/i.test(((G.builds[k].parts.groupset || {}).name || "") + ((G.builds[k].parts.frame || {}).name || ""))) return "";
            const ci = cell.cand && Catalog.byId(cell.cand);
            const [c, why] = diskCarry(slot === "fork" ? "frame" : slot, ci ? ci.name : p.name);
            return `<p class="small mx-dc-why"><i class="mx-dc ${c}">${{ ok: "ディスク◎", cond: "ディスク△", no: "ディスク×" }[c]}</i> ${esc(why)}</p>`;
          })()}
          ${cell.cand ? candSheet(cell.cand) : ""}
          <div class="mx-now">
            ${it && it.photoId ? photoTag(it.photoId, "mx-thumb big") : `<span class="mx-thumb big empty">${sl.icon}</span>`}
            <div><small>いま付いているパーツ${comps ? `(${comps.length}点・合計)` : ""}</small><strong>${inBar ? "一体型ハンドルに含む" : comps ? "" : esc(p.name)}</strong>
              ${comps ? `<div class="mx-comps">${comps.map((c, i) => `<div><span>${c.side ? `<b class="mx-side">${c.side === "front" ? "F" : "R"}</b>` : ""}${esc(c.name)}${c.half ? "(片側分)" : ""}</span><b>${(+c.g || 0).toLocaleString()}g</b><button class="mx-x small" data-comp-del="${i}" aria-label="外す">×</button></div>`).join("")}</div>` : ""}
              <small>${inBar ? "0 g" : (+p.g || 0).toLocaleString() + " g"}${off ? " ・ 外しています" : ""}</small>
              <div class="g-plan-btns">${inBar ? "" : `<button class="btn sub" data-mount="${slot}">${off ? "取り付ける" : "外す"}</button>`}${it ? `<button class="link" data-lib-edit="${it.id}">マイパーツを編集</button>` : ""}</div></div>
          </div>
          ${slot === "groupset" && k !== "current" ? groupRecHtml() : ""}
          ${inBar || off ? "" : partInfoHtml(k, slot)}
          ${inBar ? "" : altRecHtml(k, slot)}
          ${slot === "bartape" ? `<p class="muted small">小物の一部: ボトルケージ「${esc((G.builds[k].parts.cages || {}).name || "")}」<button class="link" type="button" data-cell="cages" data-k="${k}">ケージを替える</button></p>` : slot === "cages" ? `<p class="muted small">小物の一部です。<button class="link" type="button" data-cell="bartape" data-k="${k}">バーテープに戻る</button></p>` : ""}
          ${slot === "frame" ? forkInSet(k) : slot === "fork" ? `<p class="muted small">フレームセットの一部です。<button class="link" type="button" data-cell="frame" data-k="${k}">フレームセットに戻る</button></p>` : ""}
          ${wrong
            .map(
              (w) => `<div class="notice warn mx-misfit">⚠️ 「${esc(w.name)}」は${esc(w.what)}っぽいです${w.code ? `(型番 ${esc(w.code)})` : ""}。${esc(Parts.slotName(w.to))}のパーツではありませんか?
                ${w.libId ? `<button class="btn sub" data-misfit-move="${w.libId}" data-to="${w.to}">${esc(Parts.slotName(w.to))}へ移動</button>` : `<small>マイパーツではないので、下の「数値を細かく」で名前を直すか、「外す」を押してください</small>`}</div>`
            )
            .join("")}
          <p class="g-sub">マイパーツから付け替える${multi ? "・追加する" : ""}</p>
          ${sided ? `<p class="muted small">フロントとリアは別々に付けられます。「フロントに」を押すとフロントだけ入れ替わり、リアはそのまま残ります(重さは前後の合計)。2本セットのものは「前後ペアで」。</p>` : multi ? `<p class="muted small">「＋追加」で、いまのパーツに足して付けられます(重さは合計)。</p>` : ""}
          ${
            others.length
              ? others
                  .map(
                    (x) => `<div class="g-lib">${photoTag(x.photoId)}<div class="g-lib-text"><strong>${esc(Library.displayName(x))}</strong><small>${(+x.g || 0).toLocaleString()}g${specSummary(x)}</small></div>
                      <div class="g-lib-actions">${
                        sided
                          ? `<button class="btn sub" data-lib-side="front" data-lib-id="${x.id}" data-target="${k}">フロントに</button><button class="btn sub" data-lib-side="rear" data-lib-id="${x.id}" data-target="${k}">リアに</button><button class="btn sub" data-lib-side="pair" data-lib-id="${x.id}" data-target="${k}">前後ペアで</button>`
                          : `${multi ? `<button class="btn sub" data-lib-add="${x.id}" data-target="${k}">＋追加</button>` : ""}<button class="btn sub" data-lib-put="${x.id}" data-target="${k}">${multi ? "入れ替え" : "付ける"}</button>`
                      }<button class="link" data-lib-edit="${x.id}">編集</button></div></div>`
                  )
                  .join("")
              : `<p class="muted small">この部位のマイパーツはほかにありません。</p>`
          }
          <div class="g-plan-btns"><label class="btn sub g-file">📷 写真で登録<input type="file" accept="image/*" multiple id="quick-files-slot" data-hint="${slot}" hidden /></label><button class="btn sub" data-lib-new="${slot}">＋ 手で登録</button></div>
          <details class="g-cat" ${sheetEdit ? "open" : ""} id="mx-edit"><summary>✏️ 目安・数値を細かく</summary>${inBar ? "" : editor(slot, true)}</details>
        </div>
      </div>`;
  }

  function openCell(slot, k, cand) {
    cell = { slot, k, cand: cand || null };
    selected = slot;
    sheetEdit = false;
    const switched = G.active !== k;
    G.active = k;
    if (switched) {
      changed();
      renderAll();
    } else renderPanel();
    if (has3D) View3D.highlight(slot, true);
  }

  // ---------- 自分のバイクの3Dスキャン(GLB) ----------
  // スキャンアプリ(Polycam・Luma・Scaniverse など)で書き出した GLB を読み込んで、プログラムのバイクの代わりに表示する。
  // ファイルはこの端末の IndexedDB だけに置く(大きいので同期しない)。向きや大きさの微調整(G.scan.tf)は同期する
  const SCAN_KEY = "scan-bike";
  const scan = { blob: null, loading: false, status: "", info: null, checked: false };
  const scanTf = () => Object.assign({ rotY: 0, flip: false, scale: 1, dx: 0, dy: 0 }, (G.scan && G.scan.tf) || {});
  async function scanInit() {
    if (scan.checked || !G.scan) return;
    scan.checked = true;
    try {
      scan.blob = await Library.getPhoto(SCAN_KEY);
    } catch (e) {
      scan.blob = null;
    }
    if (scan.blob && G.scan.on) await scanShow(true);
    else renderPanel();
  }
  function scanShow(on) {
    return new Promise((resolve) => {
      if (!has3D) return resolve();
      if (!on || !scan.blob) {
        View3D.setScan(null);
        renderTools();
        return resolve();
      }
      scan.loading = true;
      renderPanel();
      scan.blob.arrayBuffer().then((buf) =>
        View3D.setScan(buf, scanTf(), (err, info) => {
          scan.loading = false;
          if (err) {
            scan.status = "読み込めませんでした: " + (err.message || err);
            G.scan.on = false;
          } else {
            scan.status = "";
            scan.info = info;
            G.scan.on = true;
            if (mode !== "mechanic") setMode("mechanic");
          }
          save();
          renderTools();
          renderPanel();
          resolve();
        })
      );
    });
  }
  async function scanLoadFile(file) {
    if (!file) return;
    if (!/\.glb$/i.test(file.name) && file.type !== "model/gltf-binary") {
      scan.status = "GLB形式(.glb)のファイルを選んでください。スキャンアプリの書き出しで「GLB」か「glTF(binary)」を選びます";
      return renderPanel();
    }
    scan.status = "保存しています…";
    renderPanel();
    try {
      await Library.putPhoto(SCAN_KEY, file);
    } catch (e) {
      scan.status = "この端末に保存できませんでした(空き容量が足りないかもしれません)";
      return renderPanel();
    }
    scan.blob = file;
    G.scan = { name: file.name, size: file.size, tf: { rotY: 0, flip: false, scale: 1, dx: 0, dy: 0 }, on: true, at: Date.now() };
    save();
    await scanShow(true);
  }
  async function scanDelete() {
    if (!confirm("スキャンしたバイクのモデルを、この端末から消しますか?")) return;
    try {
      await Library.deletePhoto(SCAN_KEY);
    } catch (e) {}
    scan.blob = null;
    scan.info = null;
    G.scan = null;
    save();
    if (has3D) View3D.setScan(null);
    renderTools();
    renderPanel();
  }
  function scanAdjust(k) {
    const tf = scanTf();
    if (k === "rot") tf.rotY = (tf.rotY + Math.PI / 2) % (Math.PI * 2);
    if (k === "flip") tf.flip = !tf.flip;
    if (k === "big") tf.scale = Math.min(3, +(tf.scale * 1.05).toFixed(3));
    if (k === "small") tf.scale = Math.max(0.3, +(tf.scale / 1.05).toFixed(3));
    if (k === "up") tf.dy = +(tf.dy + 0.02).toFixed(3);
    if (k === "down") tf.dy = +(tf.dy - 0.02).toFixed(3);
    if (k === "fwd") tf.dx = +(tf.dx + 0.03).toFixed(3);
    if (k === "back") tf.dx = +(tf.dx - 0.03).toFixed(3);
    if (k === "reset") Object.assign(tf, { rotY: 0, flip: false, scale: 1, dx: 0, dy: 0 });
    G.scan.tf = tf;
    save();
    if (has3D) View3D.updateScan(tf);
    renderPanel();
  }
  function scanHtml() {
    const mb = (n) => (n / 1048576).toFixed(1) + "MB";
    const tf = scanTf();
    const body = !G.scan
      ? `<p class="small">スマホの3Dスキャンアプリ(Polycam・Luma AI・Scaniverse・KIRI Engine など)で自転車を一周撮って、<b>GLB形式</b>で書き出したファイルを読み込むと、ここのバイクが自分のバイクそのものになります。</p>
         <p class="muted small">明るい場所で、無地の背景の前に置いて、ゆっくり一周半くらい撮るときれいに出ます。パーツの付け替えは3Dに反映されなくなります(数値はこれまでどおり)。ファイルはこの端末の中だけに置き、同期しません。</p>`
      : !scan.blob
        ? `<p class="small">「${esc(G.scan.name)}」(${mb(G.scan.size)})を別の端末で読み込んでいます。モデルのファイルは端末ごとに置くので、この端末でも使うにはもう一度ファイルを選んでください。</p>`
        : `<p class="small"><b>${esc(G.scan.name)}</b> ${mb(G.scan.size)}${scan.info ? `・三角形 ${Math.round(scan.info.tris).toLocaleString()}` : ""}${scan.loading ? "・読み込み中…" : G.scan.on ? "・表示中" : ""}</p>
           <div class="g-plan-btns"><button class="btn sub" data-scan="toggle">${G.scan.on ? "プログラムのバイクに戻す" : "スキャンを表示する"}</button><button class="link danger" data-scan="delete">この端末から消す</button></div>
           ${
             G.scan.on
               ? `<p class="g-sub">向き・大きさを合わせる</p>
                  <div class="g-scan-adj">
                    <button class="g-chip2" data-scan="rot">↻ 90°回す</button><button class="g-chip2 ${tf.flip ? "on" : ""}" data-scan="flip">上下さかさま</button>
                    <button class="g-chip2" data-scan="big">大きく</button><button class="g-chip2" data-scan="small">小さく</button>
                    <button class="g-chip2" data-scan="up">上へ</button><button class="g-chip2" data-scan="down">下へ</button>
                    <button class="g-chip2" data-scan="fwd">前へ</button><button class="g-chip2" data-scan="back">後ろへ</button>
                    <button class="link" data-scan="reset">自動の位置に戻す</button>
                  </div>
                  <p class="muted small">長い方向を前後、薄い方向を左右とみなして自動で置いています。横から見て逆向きなら「90°回す」を2回、天地が逆なら「上下さかさま」を押してください。大きさは ${tf.scale.toFixed(2)}倍。</p>`
               : ""
           }`;
    return `<section class="card g-scan"><h2>📦 自分のバイク(3Dスキャン)</h2>${body}
      ${scan.status ? `<p class="notice warn small">${esc(scan.status)}</p>` : ""}
      <div class="g-plan-btns"><label class="btn sub g-file">📂 GLBファイルを選ぶ<input type="file" accept=".glb,model/gltf-binary" id="scan-file" hidden /></label></div>
    </section>`;
  }

  // ---------- デュエルのモンスター(3Dモデル) ----------
  // GLB を読み込むと、その場で1枚の絵に焼いて端末に保存する。走行中のデュエルの盤面・演出でモンスターの姿になる
  const monUi = { busy: "", status: "", open: false };
  const monTf = (id) => Object.assign({ rotY: 0, flip: false }, (G.monsters && G.monsters[id]) || {});
  async function monLoadFile(id, file) {
    if (!file || typeof MonsterArt === "undefined") return;
    if (!/\.glb$/i.test(file.name) && file.type !== "model/gltf-binary") {
      monUi.status = "GLB形式(.glb)のファイルを選んでください";
      return renderPanel();
    }
    if (!has3D) {
      monUi.status = "この端末では3D表示が使えないため、モデルを読み込めません";
      return renderPanel();
    }
    monUi.busy = id;
    monUi.status = "";
    renderPanel();
    try {
      const tf = { rotY: 0, flip: false };
      await MonsterArt.assign(id, file, tf);
      G.monsters = Object.assign({}, G.monsters, { [id]: Object.assign(tf, { file: file.name, size: file.size, at: Date.now() }) });
      save();
    } catch (e) {
      monUi.status = "読み込めませんでした: " + (e.message || e);
    }
    monUi.busy = "";
    renderPanel();
  }
  async function monAction(id, a) {
    if (a === "del") {
      if (!confirm(`「${id.replace(/^\*/, "")}」のモデルを消しますか?`)) return;
      await MonsterArt.remove(id).catch(() => {});
      const m = Object.assign({}, G.monsters);
      delete m[id];
      G.monsters = m;
      save();
      return renderPanel();
    }
    const tf = monTf(id);
    if (a === "rot") tf.rotY = (tf.rotY + Math.PI / 2) % (Math.PI * 2);
    if (a === "flip") tf.flip = !tf.flip;
    monUi.busy = id;
    renderPanel();
    try {
      await MonsterArt.rerender(id, tf);
      G.monsters[id] = Object.assign(G.monsters[id] || {}, { rotY: tf.rotY, flip: tf.flip });
      save();
    } catch (e) {
      monUi.status = e.message || String(e);
    }
    monUi.busy = "";
    renderPanel();
  }
  // レースデュエルの相棒の図鑑。絵は、自分で読み込んだ3Dモデル → いまの3Dの姿(レースで組み立てる姿を撮った絵) → 絵文字 の順
  function monstersHtml() {
    if (typeof MonsterArt === "undefined") return "";
    const n = Object.keys(G.monsters || {}).length;
    const nMon = MonsterArt.SLOTS.filter((sl) => sl.card).length;
    const cards = MonsterArt.SLOTS.map((sl) => {
      const meta = (G.monsters || {})[sl.id];
      const has = MonsterArt.has(sl.id);
      const c = sl.card, p = sl.partner || {};
      const busy = monUi.busy === sl.id ? `<i class="tc-busy">絵にしています…</i>` : "";
      const por = MonsterArt.por && MonsterArt.por(sl.id);
      const art = has ? `<img src="${MonsterArt.url(sl.id)}" alt="" />` : por ? `<img src="${por}" alt="" loading="lazy" decoding="async" />` : `<span class="tc-crest">${sl.icon}</span>`;
      // デュエルと同じカード(TCard)で見せる。文は相棒としての技。共通の枠(自分・相手)も同じ表面
      const cc = c
        ? { kind: "monster", name: sl.id, icon: sl.icon, lv: c.lv, atk: c.atk, attr: c.attr, type: p.type || c.type }
        : sl.id === "*you"
          ? { kind: "monster", name: "自分(共通)", icon: sl.icon, attr: "風", type: "共通" }
          : { kind: "monster", name: "相手(共通)", icon: sl.icon, attr: "闇", type: "共通" };
      const text = c ? p.text || "" : sl.id === "*you" ? "上で決めていない自分の相棒が、全部この姿になる。" : "相手の相棒が、全部この姿になる。";
      const face = TCard.html(cc, sl.id === "*opp" ? "opp" : "you", { kind: c ? p.kind || "effect" : sl.id === "*opp" ? "opp" : "normal", art, artExtra: busy, text, race: true });
      // カードを押すと3Dで見る(組み立ての姿がある相棒と、GLB を入れたカード)
      const view = typeof MonView !== "undefined" && MonView.can(sl.id);
      return `<div class="tc-wrap ${has ? "has" : ""}">
        ${view ? `<div class="tc-view" data-mon-view="${esc(sl.id)}" role="button" tabindex="0" title="押すと3Dで見られます" aria-label="${esc(cc.name)}を3Dで見る">${face}</div>` : face}
        <div class="tc-btns"><label class="g-chip2 g-file">📂 GLB<input type="file" accept=".glb,model/gltf-binary" data-mon-file="${esc(sl.id)}" hidden /></label>
          ${has ? `<button class="g-chip2" data-mon="rot" data-mon-id="${esc(sl.id)}">↻</button><button class="g-chip2 ${meta && meta.flip ? "on" : ""}" data-mon="flip" data-mon-id="${esc(sl.id)}">⇅</button><button class="g-chip2" data-mon="del" data-mon-id="${esc(sl.id)}">🗑</button>` : ""}</div>
        ${meta && !has ? `<small class="tc-note">この端末にはファイルがありません</small>` : ""}
        ${sl.prompt ? `<details class="tc-prompt"><summary>作るときの例</summary><code>${esc(sl.prompt)}</code></details>` : ""}
      </div>`;
    }).join("");
    return `<section class="card g-mons"><h2>🐉 レースの相棒 <span class="g-total">${nMon}体${n ? `・自分のモデル ${n}` : ""}</span></h2>
      <p class="muted small">レースデュエルで、自転車の上を飛んでついてくる相棒です(第2弾で登場)。<b>カードを押すと、3Dで回して見られます。</b>「📂 GLB」で好きな3Dモデルにも替えられます(↻ 90°回す・⇅ 上下を返す。ファイルはこの端末だけ)。</p>
      ${monUi.status ? `<p class="notice warn small">${esc(monUi.status)}</p>` : ""}
      <div class="tc-grid">${cards}</div>
    </section>`;
  }


  // ---------- いまの設計思想とトレンド(チャットでまとめた内容。ガレージの上に出す) ----------
  const TREND_KEY = "cycling_trend_open";

  // リム/ディスクの計算に渡す値。どれも開くたびに取り直す(NEWのパーツ代・乗り換えの中古の値段・走りの点は今の構成から、
  // R3の売値と部品切れの時期は相場のデータ rimdisc.js から)
  const RD = typeof RimDisc !== "undefined" ? RimDisc : null;
  function decideCtx() {
    const alt = ALT_PLANS.find((x) => x.key === "alt");
    const sc = (k) => (G.builds[k] ? statsOf(G.builds[k]).total : null);
    return {
      rimUp: Math.round(upTotal("next") / 1000) * 1000 || 79000,
      discPrice: alt ? Math.round((alt.price[0] + alt.price[1]) / 2 / 10000) * 10000 : 300000,
      r3Now: RD ? RD.r3Sell : undefined,
      eolAt: RD ? RD.eolAt : undefined,
      scores: { next: sc("next"), alt: sc("alt") },
    };
  }
  const manYen = (n) => (Math.abs(n) / 10000).toFixed(1) + "万円";
  // 論点の表: リムのまま(NEW)と、ディスクへ(乗り換え TCR PRO DISC)。重さ・走りの点・お金は今の構成から毎回計算する
  function rimDiscRows() {
    const nx = G.builds.next, alt = G.builds.alt;
    if (!nx || !alt) return null;
    const kgN = bikeGrams(nx) / 1000, kgA = bikeGrams(alt) / 1000;
    const sN = statsOf(nx), sA = statsOf(alt);
    const sum = typeof Decide !== "undefined" ? Decide.summary(decideCtx()) : null;
    const rows = [
      { label: "重さ", rim: kgTxt(kgN), disc: kgTxt(kgA), win: Math.abs(kgN - kgA) < 0.05 ? "" : kgN < kgA ? "rim" : "disc", calc: true },
      { label: "走りの点", rim: `${sN.total}点(${sN.rank})`, disc: `${sA.total}点(${sA.rank})`, win: sN.total === sA.total ? "" : sN.total > sA.total ? "rim" : "disc", calc: true },
    ];
    if (sum) rows.push({ label: `お金(${sum.T}年の正味)`, rim: manYen(sum.A), disc: manYen(sum.B), win: Math.abs(sum.A - sum.B) < 5000 ? "" : sum.A < sum.B ? "rim" : "disc", calc: true });
    for (const pt of (RD && RD.points) || []) {
      let note = pt.note || "";
      // 部品切れは、お金の行(Decide)にも入っている。今の値(自分で変えた値を含む)で書く
      if (pt.money && sum) {
        const p = sum.p;
        note = p.eolYear < sum.T
          ? `お金の行にも入れてあります: ${RD.ymText(p.eolAt)}からリムの修理代を年${(p.eolExtra / 10000).toFixed(1)}万円上乗せし、売値も毎年さらに${p.eolDrop}%下げて計算`
          : `部品切れの時期(${RD.ymText(p.eolAt)})が${sum.T}年の計算より先なので、お金の行には入っていません`;
      }
      rows.push({ label: pt.label, rim: pt.rim, disc: pt.disc, win: pt.win, note, more: pt.more || "" });
    }
    return { rows, kgN, kgA, sN, sA, sum };
  }
  function trendHtml() {
    let open = true;
    try {
      open = localStorage.getItem(TREND_KEY) !== "0";
    } catch (e) {}
    const r = rimDiscRows();
    const age = RD ? RD.ageDays() : 0;
    const say = (w) => (w === "rim" ? "リムのまま" : "ディスク");
    // 結論は2つの札だけ(お金・走り)。くわしい話は、下の「くわしく」の中へ
    let verdict = "";
    if (r) {
      const money = r.rows.find((x) => x.label.startsWith("お金")), ride = r.rows[1];
      const chip = (k, w, sub) => `<span class="rd-chip ${w || "even"}"><small>${k}</small><b>${w ? say(w) : "ほぼ同じ"}</b>${sub ? `<em>${sub}</em>` : ""}</span>`;
      verdict = `<div class="rd-verdict">${money ? chip("お金", money.win, money.win ? `${r.sum.T}年で ${manYen(r.sum.A - r.sum.B)} 安い` : "") : ""}${chip("走り", ride.win, ride.win ? `${Math.abs(r.sN.total - r.sA.total)}点・${Math.abs(r.kgN - r.kgA).toFixed(2)}kg` : "")}</div>`;
    }
    const cell = (row, side) => `<td class="${row.win === side ? "win " + side : ""}">${esc(row[side])}</td>`;
    const table = r
      ? `<div class="dc-scroll"><table class="dc-table rd-table">
          <tr><th></th><th>リムのまま<small>NEW</small></th><th>ディスクへ<small>TCR PRO DISC</small></th></tr>
          ${r.rows.map((row) => `<tr><td>${esc(row.label)}</td>${cell(row, "rim")}${cell(row, "disc")}</tr>`).join("")}
        </table></div>`
      : "";
    const tiles = RD
      ? `<div class="tr-tiles rd-tiles">${RD.facts
          .map(
            (f) => `<div class="tr-tile">${f.side ? `<i class="rd-side ${f.side}">${f.side === "rim" ? "リム有利" : "ディスク有利"}</i>` : ""}<small>${esc(f.label)}</small><b>${esc(f.big)}</b><span>${esc(f.text)}</span>
              <em class="rd-src">${f.src.map(([n, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a>`).join(" ・ ")}</em></div>`
          )
          .join("")}</div>`
      : "";
    // くわしく: 計算の前提・部品切れの扱い・それぞれの説明(画面に出す文字を減らすため、閉じておく)
    const more = [];
    if (r) for (const row of r.rows) if (row.more || row.note) more.push(`<li><b>${esc(row.label)}</b> ${esc([row.more, row.note].filter(Boolean).join(" "))}</li>`);
    if (RD) for (const f of RD.facts) more.push(`<li><b>${esc(f.label)}</b>(${esc(f.at)}) ${esc(f.more || f.text)}</li>`);
    const moreHtml = `<details class="rd-more"><summary>くわしく(説明・前提)</summary><ul>${more.join("")}<li>重さ・走りの点・お金は、NEW と乗り換えの今の構成から、開くたびに計算し直します。相場と新製品は週に1回確かめて更新します。</li></ul></details>`;
    return `<details class="card g-trend" id="g-trend" ${open ? "open" : ""}>
      <summary>💡 リムのまま? ディスクへ?<small>相場の確認 ${RD ? `${esc(RD.checked)}(${age === 0 ? "今日" : age + "日前"})` : "—"}</small></summary>
      ${RD && age > 21 ? `<p class="rd-old">⚠ 相場を確かめてから${age}日たっています。値段や新製品が古いかもしれません。</p>` : ""}
      ${verdict}
      ${table}
      <h3 class="rd-h">相場と新製品</h3>
      ${tiles}
      ${moreHtml}
      ${typeof Decide !== "undefined" ? Decide.html(decideCtx()) : ""}
    </details>`;
  }

  function fixHtml() {
    const f = G.currentFix;
    if (!f || f.id !== CURRENT_FIX.id || f.dismissed) return "";
    const cur = G.builds.current.parts;
    return `<section class="card g-chatrec">
      <h2>📏 装着済みを実測${f.kg}kgに合わせて更新しました</h2>
      <p class="small">公式・公称の重さがわかるパーツ(アクシウム 845g/995g、ST-5700 484g、RD-5701 238g、KMC X10 273g、TEKTRO RX1 150g×2 など)はその値に。公表値のないフレームとフォークは、実測から逆算しました(フレーム ${(+cur.frame.g).toLocaleString()}g・フォーク ${(+cur.fork.g).toLocaleString()}g)。「目安」と書いた所は、測れたら書き換えてください。</p>
      <div class="g-plan-btns">${f.undone ? `<span class="g-tag">前の内容に戻しました</span>` : f.prev ? `<button class="link" data-curfix="undo">前の内容に戻す</button>` : ""}<button class="link" data-curfix="hide">閉じる</button></div>
    </section>`;
  }

  function chatRecHtml() {
    if (!G.chatRec || G.chatRec.id !== CHAT_REC.id || G.chatRec.dismissed) return "";
    const cur = G.builds.current;
    let saved = 0, yenSum = 0;
    const rows = CHAT_REC.items
      .map((id) => Catalog.byId(id))
      .filter(Boolean)
      .map((it) => {
        const d = it.kind === "delta" ? it.deltaG : Math.max(0, ((cur.parts[it.slot] || {}).g || 0) - it.g);
        saved += d;
        yenSum += Catalog.cost(it, true);
        return `<li><b>${esc(it.name)}</b>${d ? ` <em class="good">−${d}g</em>` : ""}<small>${esc(CHAT_REC.why[it.id] || "")}</small></li>`;
      })
      .join("");
    return `<section class="card g-chatrec">
      <h2>💬 ${esc(CHAT_REC.title)}をNEWに入れました</h2>
      <ul>${rows}</ul>
      <p class="small">合計 <b class="good">−${saved.toLocaleString()}g</b>・中古中心で約${Catalog.yen(Math.round(yenSum / 1000) * 1000)}</p>
      <div class="g-plan-btns">${G.chatRec.undone ? `<span class="g-tag">前のNEWに戻しました</span>` : G.chatRec.prevNext ? `<button class="link" data-chatrec="undo">前のNEWに戻す</button>` : ""}<button class="link" data-chatrec="hide">閉じる</button></div>
    </section>`;
  }

  // 使う回数の少ないものは、畳んでおく(開け閉めは覚える)
  const openFolds = new Set();
  function foldCard(id, title, sub, inner, force) {
    return `<details class="card g-fold-card g-tools" data-fold="${id}" ${force || openFolds.has(id) ? "open" : ""}><summary>${title}<small>${sub}</small></summary>${inner}</details>`;
  }

  function partsPanel() {
    const b = B();
    const rows = Parts.SLOTS.map((sl) => {
      const p = b.parts[sl.id] || { name: "(なし)", g: 0 };
      // 一体型ハンドルなら、ステムはハンドルに含まれる(単体では不要)
      const inBar = sl.id === "stem" && barIntegrated(b);
      const off = !inBar && p.mounted === false;
      return `
        <div class="g-part ${selected === sl.id ? "sel" : ""} ${off ? "off" : ""}">
          <button class="g-part-main" data-slot="${sl.id}">
            <span class="g-part-icon">${sl.icon}</span>
            <span class="g-part-text"><small>${sl.name}</small>${inBar ? "一体型ハンドルに含む" : (p.libId ? "📘 " : "") + esc(p.name)}${!inBar && p.shop && p.shop.used ? `<em class="g-used">中古 ${Catalog.yen(p.shop.used[0])}〜${p.shop.used[1].toLocaleString()}</em>` : !inBar && p.shop ? `<em class="g-used">新品のみ ${Catalog.yen(p.shop.price)}</em>` : ""}</span>
            <span class="g-part-g">${inBar ? "0 g" : off ? "取り外し中" : (+p.g || 0).toLocaleString() + " g"}</span>
          </button>
          ${needsDecal(p, sl.id) ? `<button class="g-mount g-decal-btn" data-decal-lib="${p.libId}">🎨 ロゴを貼る</button>` : ""}
          ${inBar ? "" : `<button class="g-mount" data-mount="${sl.id}">${off ? "取り付け" : "外す"}</button>`}
        </div>
        ${selected === sl.id ? `<div class="g-editor">${editor(sl.id)}</div>` : ""}`;
    }).join("");
    void rows;
    return `
      ${libForm ? libFormHtml() : ""}
      ${importRev ? importHtml() : ""}
      ${matrixHtml()}
      ${"" /* 写真から作ったバイクは、左のガレージに直接出す(View3D.setPhotoBike) */}
      ${cell ? sheetHtml() : ""}
      ${comparePanel()}
      ${"" /* チャットのおすすめの案内は出さない(NEWの中身はそのまま) */}
      ${"" /* 「ランクA・Sの構成」のカードは出さない */}
      ${pcatHtml()}
      ${foldCard("reg", "📷 パーツを登録する・マイパーツ", "写真から登録、表の読み込み、バックアップ", quickHtml() + libraryHtml(), quick.entries.length > 0 || dataOpen || pasteOpen)}
      ${foldCard("model", "📦 自分のバイクの3Dスキャン", "スキャンアプリのGLBを読み込む", scanHtml(), false)}
      ${foldHtml()}`;
  }

  // ---------- 写真でパーツ登録(読み取り → 確認 → 組み込み) ----------
  const quick = { entries: [], target: "current", aiOpen: false, busy: 0 };

  function quickHtml() {
    const rows = quick.entries
      .map((e, i) => {
        if (e.status === "reading")
          return `<div class="q-row">${e.url ? `<img class="q-thumb" src="${e.url}" alt="" />` : `<span class="q-thumb"></span>`}<div class="q-body"><strong>読み取り中…</strong><small>${e.msg || ""}</small><i class="q-bar" style="width:${Math.round((e.progress || 0.1) * 100)}%"></i></div></div>`;
        const r = e.res;
        const conf = Math.round((r.confidence || 0) * 100);
        return `<div class="q-row ${e.include ? "" : "off"}">
          <div class="q-thumb" style="background-image:url('${e.url}');background-size:${(100 / Math.max(0.05, e.crop[2] - e.crop[0])).toFixed(1)}% ${(100 / Math.max(0.05, e.crop[3] - e.crop[1])).toFixed(1)}%;background-position:${((e.crop[0] / Math.max(0.0001, 1 - (e.crop[2] - e.crop[0]))) * 100).toFixed(1)}% ${((e.crop[1] / Math.max(0.0001, 1 - (e.crop[3] - e.crop[1]))) * 100).toFixed(1)}%"></div>
          <div class="q-body">
            <div class="q-line"><select data-q="slot" data-i="${i}">${Parts.SLOTS.map((sl) => `<option value="${sl.id}" ${sl.id === r.slot ? "selected" : ""}>${sl.name}</option>`).join("")}</select>
              <label class="q-inc"><input type="checkbox" data-q="include" data-i="${i}" ${e.include ? "checked" : ""} />組み込む</label></div>
            <div class="q-line"><input type="text" data-q="brand" data-i="${i}" value="${esc(r.brand || "")}" placeholder="メーカー" /><input type="text" data-q="model" data-i="${i}" value="${esc(r.model || "")}" placeholder="モデル" /></div>
            <div class="q-line"><span class="g-in"><input type="number" inputmode="decimal" data-q="weight_g" data-i="${i}" value="${r.weight_g || ""}" placeholder="重さ" /><em>g</em></span>
              <small class="q-conf ${conf >= 70 ? "up" : conf >= 40 ? "" : "down"}">確かさ ${conf}%</small></div>
            <small class="muted">${esc(r.note || "")}${/^https?:/.test(r.weight_source || "") ? ` <a href="${esc(r.weight_source)}" target="_blank" rel="noopener">重さの出典</a>` : r.weight_source ? `(重さ: ${esc(r.weight_source)})` : ""}${Object.keys(r.specs || {}).length ? `<br>仕様: ${esc(Object.entries(r.specs).map(([k, v]) => k + "=" + v).join(", "))}` : ""}</small>
          </div></div>`;
      })
      .join("");
    const ready = quick.entries.filter((e) => e.status === "ok" && e.include).length;
    return `
      <section class="card q-card">
        <h2>📷 写真でパーツ登録</h2>
        <p class="small">パーツの写真(自転車全体の写真でもOK)を選ぶだけで、部位・メーカー・モデル・重さを読み取り、3Dのバイクに写真ごと組み込みます。</p>
        <label class="btn start g-file">📷 写真を選ぶ(何枚でも)<input type="file" accept="image/*" multiple id="quick-files" hidden /></label>
        <p class="small">${
          AI.ready
            ? `🤖 AIで読み取り(${esc(AI.MODELS[AI.opts.model].label)}・${AI.opts.search ? "ネットで重さを確認・" + AI.MODELS[AI.opts.model].costSearch : AI.MODELS[AI.opts.model].cost}/枚)。`
            : `🆓 無料の読み取り: 写真の文字(ロゴ・型番)とアプリのカタログから読みます。AIを使うと、刻印が読めない写真でもモデルと正確な重さがわかります。`
        } <button class="link" data-quick="ai">AIの設定</button> ・ <button class="link" data-lib-new="">写真なしで手で登録</button></p>
        ${
          quick.aiOpen
            ? `<div class="q-ai">
                <p class="small">Anthropic の API キーを入れると、Claude が写真を見てパーツを判定します。料金は自分のアカウントにかかります(下は1枚あたりの目安)。キーは<a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">こちら</a>で作れます(この端末の中だけに保存し、同期はしません)。</p>
                <input type="password" id="ai-key" placeholder="${AI.ready ? esc(AI.maskedKey) + "(保存済み)" : "sk-ant-…"}" autocomplete="off" />
                ${Object.entries(AI.MODELS)
                  .map(([id, m]) => `<label class="check"><input type="radio" name="ai-model" data-ai-model="${id}" ${AI.opts.model === id ? "checked" : ""} /><span>${esc(m.label)}<small>読み取り ${m.cost} ・ ネットで確認 ${m.costSearch}</small></span></label>`)
                  .join("")}
                <label class="check"><input type="checkbox" id="ai-search" ${AI.opts.search ? "checked" : ""} /><span>重さ・仕様をネットでメーカーの公表値と確かめる<small>正確になりますが、検索1回ごとに約1.5円+α高くなります。オフでも、AIが覚えている公表値を入れます</small></span></label>
                <div class="g-plan-btns"><button class="btn sub" data-quick="ai-save">保存</button>${AI.ready ? `<button class="link danger" data-quick="ai-off">キーを消す</button>` : ""}</div>
              </div>`
            : ""
        }
        ${rows ? `<div class="q-list">${rows}</div>` : ""}
        ${
          ready
            ? `<div class="q-foot"><label class="g-field"><span>組み込む先</span><select id="quick-target"><option value="current" ${quick.target === "current" ? "selected" : ""}>装着済み(いまのバイク)</option><option value="next" ${quick.target === "next" ? "selected" : ""}>NEW</option></select></label>
               <button class="btn start" data-quick="commit">⚙️ ${ready}点を登録して組み込む</button>
               <button class="link" data-quick="clear">やめる</button></div>`
            : quick.entries.length && !quick.busy
              ? `<button class="link" data-quick="clear">やめる</button>`
              : ""
        }
      </section>`;
  }

  async function quickAdd(files, hintSlot) {
    for (const file of files) {
      const entry = { status: "reading", progress: 0.05, msg: "写真を準備しています" };
      quick.entries.push(entry);
      quick.busy++;
      renderPanel();
      try {
        const blob = await Library.resize(file, 2400);
        const photoId = "ph" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
        await Library.putPhoto(photoId, blob);
        const url = (photoUrls[photoId] = URL.createObjectURL(blob));
        Object.assign(entry, { url, photoId, msg: AI.ready ? "AIがパーツを見ています(ネットで重さを確かめるので、少しかかります)" : "写真の文字を読んでいます" });
        renderPanel();
        const crop = await QuickAdd.detectCrop(blob);
        let items, aiNote = "";
        if (AI.ready) {
          try {
            items = await AI.identify(blob, hintSlot ? `この写真は「${Parts.slotName(hintSlot)}」(slot=${hintSlot})のパーツです` : "");
          } catch (e) {
            aiNote = e.status === 401 ? "AIのキーが正しくありません。" : "AIで読み取れなかったので、無料の読み取りにしました。";
          }
        }
        if (!items || !items.length)
          items = await QuickAdd.ruleIdentify(
            blob,
            (p) => {
              entry.progress = 0.2 + p * 0.8;
              renderPanel();
            },
            hintSlot
          );
        // 1枚の写真から複数のパーツ(自転車全体の写真)なら、それぞれの範囲を使う
        const whole = items.length > 1;
        const idx = quick.entries.indexOf(entry);
        const made = items.map((r) => ({
          status: "ok",
          include: true,
          photoId,
          url,
          w: crop.w,
          h: crop.h,
          crop: r.bbox || (crop.plain ? crop.crop : [0, 0, 1, 1]),
          whole: whole && !r.bbox,
          res: Object.assign(r, { note: aiNote + (r.note || "") }),
          blob,
        }));
        quick.entries.splice(idx, 1, ...made);
      } catch (e) {
        Object.assign(entry, { status: "ok", include: false, crop: [0, 0, 1, 1], res: { slot: "accessories", brand: "", model: "", weight_g: 0, note: "この写真は読み取れませんでした", specs: {}, confidence: 0 } });
      }
      quick.busy--;
      renderPanel();
    }
  }

  async function quickCommit() {
    const list = quick.entries.filter((e) => e.status === "ok" && e.include);
    if (!list.length) return;
    const target = quick.target;
    const items = [];
    for (const e of list) {
      const r = e.res;
      const known = new Set((Library.SPEC_FIELDS[r.slot] || []).map((f) => f.k));
      const specs = {};
      for (const [k, v] of Object.entries(r.specs || {})) if (known.has(k)) specs[k] = v;
      let color = /^#[0-9a-f]{6}$/i.test(r.color || "") ? r.color : null;
      if (!color && r.slot === "frame" && e.blob) color = await Library.dominantColor(e.blob).catch(() => null);
      items.push({
        id: "lib" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
        slot: r.slot,
        brand: String(r.brand || "").trim(),
        model: String(r.model || "").trim() || Parts.slotName(r.slot),
        year: String(r.year || "").trim(),
        g: +r.weight_g || 0,
        url: /^https?:/.test(r.weight_source || "") ? r.weight_source : "",
        notes: r.note || "",
        specs,
        photoId: e.photoId,
        color,
        decal: QuickAdd.decalFor(r.slot, e.crop, r.view, r.facing, e.w, e.h, e.whole),
        price: +r.price_jpy || 0,
      });
    }
    const price = Math.max(0, ...items.map((x) => x.price));
    G.active = target;
    equip({ slot: items[0].slot, name: items.length > 1 ? `${items.length}点を組み込みました` : Library.displayName(items[0]), price }, () => {
      for (const it of items) {
        G.library.push(it);
        Library.apply(G.builds[target], it);
        if (it.price) G.builds[target].parts[it.slot].shop = { price: it.price, used: null };
      }
    });
    quick.entries = [];
    selected = items[0].slot;
    changed();
    renderAll();
  }

  // ---------- マイパーツ(パーツのデータベース) ----------
  const libItem = (id) => G.library.find((x) => x.id === id) || null;

  function photoTag(photoId, cls = "g-thumb") {
    if (!photoId) return `<span class="${cls} empty">📷</span>`;
    return `<img class="${cls}" data-photo="${photoId}" ${photoUrls[photoId] ? `src="${photoUrls[photoId]}"` : ""} alt="" />`;
  }

  // 写真は非同期で読むので、描画のあとで差し込む
  function loadPhotos() {
    document.querySelectorAll("img[data-photo]").forEach(async (img) => {
      const id = img.dataset.photo;
      if (!photoUrls[id]) {
        const blob = await Library.getPhoto(id).catch(() => null);
        if (!blob) return;
        photoUrls[id] = URL.createObjectURL(blob);
      }
      img.src = photoUrls[id];
    });
  }

  // パーツ表の読み込み・バックアップ(マイパーツの一覧は、組み合わせ表のマスを開くと出る)
  function libraryHtml() {
    return `
      <details class="card g-data" id="g-data" ${dataOpen || pasteOpen ? "open" : ""}>
        <summary><h2>マイパーツの読み込み・バックアップ <span class="g-total">${G.library.length}件</span></h2></summary>
        <p class="g-sub">📥 パーツ表から読み込む</p>
        <p class="muted small">表の写真(JPG・PNG)、CSV、またはバックアップのファイルを読み込めます。表計算ソフトのセルをコピーして貼り付けるのがいちばん正確です。</p>
        <div class="g-row">
          <label class="btn sub g-file">ファイル・写真を選ぶ<input type="file" accept="application/json,.json,.csv,.tsv,.txt,text/plain,text/csv,image/jpeg,image/png,.jpg,.jpeg,.png" id="lib-import" hidden /></label>
          <button class="btn sub" id="paste-toggle">表を貼り付ける</button>
        </div>
        ${
          pasteOpen
            ? `<div class="g-paste"><textarea id="paste-table" rows="6" placeholder="パーツ名・重さ(g)・備考 の列をそのまま貼り付け"></textarea><button class="chip" id="paste-read">読み取る</button></div>`
            : ""
        }
        <button class="btn sub" id="lib-export">書き出す(バックアップ)</button>
        <p class="muted small">マイパーツはこの端末の中に保存されます。機種変更のときは「書き出す」で保存したファイルを読み込めばもどせます(写真は含みません)。</p>
      </details>`;
  }

  function specSummary(it) {
    const fields = Library.SPEC_FIELDS[it.slot] || [];
    const parts = fields
      .filter((f) => it.specs && it.specs[f.k] != null && it.specs[f.k] !== "" && f.type !== "select")
      .slice(0, 3)
      .map((f) => `${f.label} ${it.specs[f.k]}${f.unit || ""}`);
    return parts.length ? " ・" + parts.join(" ・") : "";
  }

  function openLibForm(slot, id) {
    cell = null;
    const it = id ? libItem(id) : null;
    libForm = it
      ? JSON.parse(JSON.stringify(it))
      : { id: null, slot: slot || selected || "wheels", brand: "", model: "", year: "", g: "", url: "", notes: "", specs: {}, photoId: null, paste: "", note: "" };
    libForm.paste = "";
    libForm.note = "";
    renderPanel();
    const f = document.getElementById("libform");
    if (f) f.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function libFormHtml() {
    const f = libForm;
    const field = (k, label, type = "text", ph = "") =>
      `<label class="g-field"><span>${label}</span><input type="${type}" data-lf="${k}" value="${esc(f[k] == null ? "" : f[k])}" placeholder="${ph}" ${type === "number" ? 'inputmode="decimal"' : ""} /></label>`;
    const specs = (Library.SPEC_FIELDS[f.slot] || [])
      .map((sp) => {
        const v = f.specs[sp.k] == null ? "" : f.specs[sp.k];
        if (sp.type === "select")
          return `<label class="g-field"><span>${sp.label}</span><select data-lf-spec="${sp.k}">${sp.options
            .map(([ov, t]) => `<option value="${ov}" ${String(ov) === String(v) ? "selected" : ""}>${t}</option>`)
            .join("")}</select></label>`;
        return `<label class="g-field"><span>${sp.label}${sp.to ? "" : "<small>記録用</small>"}</span><span class="g-in"><input type="${sp.type === "text" ? "text" : "number"}" inputmode="decimal" data-lf-spec="${sp.k}" value="${esc(v)}" /><em>${sp.unit || ""}</em></span></label>`;
      })
      .join("");
    return `
      <section class="card g-libform" id="libform">
        <h2>${f.id ? "マイパーツを編集" : "マイパーツを登録"}</h2>
        <label class="g-field"><span>部位</span><select data-lf="slot" ${f.id ? "disabled" : ""}>${Parts.SLOTS.map(
          (sl) => `<option value="${sl.id}" ${sl.id === f.slot ? "selected" : ""}>${sl.name}</option>`
        ).join("")}</select></label>
        <div class="g-photo">
          ${photoTag(f.photoId, "g-photo-img")}
          <label class="btn sub g-file">📷 写真を${f.photoId ? "変える" : "追加"}<input type="file" accept="image/*" id="lf-photo" hidden /></label>
        </div>
        ${webPhotoHtml(f)}
        ${
          f.photoId && DECAL_SLOTS.includes(f.slot)
            ? `<div class="g-decal">
                <button class="btn sub" id="lf-decal">🎨 写真のデザインを3Dに貼る${f.decal ? "(位置合わせをやり直す)" : ""}</button>
                ${f.decal && f.decalNote ? `<p class="notice warn">${esc(f.decalNote)}</p>` : ""}
                ${f.decal ? `<p class="small">✓ 貼り付け済み。保存すると3Dに反映されます <button class="link danger" id="lf-decal-off">貼るのをやめる</button></p>` : `<p class="muted small">${DECAL_HELP[f.slot]}</p>`}
              </div>`
            : ""
        }
        ${field("brand", "メーカー", "text", "例:SHIMANO")}
        ${field("model", "モデル名", "text", "例:WH-R8170-C50")}
        ${field("year", "年式", "text", "例:2024")}
        <label class="g-field"><span>重量(公式)</span><span class="g-in"><input type="number" inputmode="decimal" data-lf="g" value="${esc(f.g)}" /><em>g</em></span></label>
        ${field("url", "公式ページのURL", "url", "https://")}
        <div class="g-paste">
          <p class="g-sub">📋 公式ページの仕様を貼り付けて読み取る</p>
          <textarea data-lf="paste" rows="4" placeholder="例:リムハイト 50mm / 重量 1,450g">${esc(f.paste)}</textarea>
          <button class="chip" id="lf-parse">読み取る</button>
          ${f.note ? `<p class="notice">${esc(f.note)}</p>` : ""}
        </div>
        ${specs ? `<p class="g-sub">寸法など(3Dと計算に反映)</p>${specs}` : ""}
        <label class="g-field"><span>メモ</span><input type="text" data-lf="notes" value="${esc(f.notes)}" placeholder="例:実測 1,463g" /></label>
        ${f.url ? `<p class="small"><a href="${esc(f.url)}" target="_blank" rel="noopener">公式ページを開く ↗</a></p>` : ""}
        <button class="btn start" id="lf-save" data-target="${f.id ? "" : G.active}">${f.id ? "保存(付けているバイクにも反映)" : `保存して${G.active === "current" ? "装着済み" : "NEW"}に付ける`}</button>
        <div class="g-row">
          ${f.id ? "" : `<button class="btn sub" id="lf-save-only">登録だけする</button>`}
          <button class="btn sub" id="lf-cancel">やめる</button>
        </div>
        ${f.id ? `<button class="link danger" id="lf-delete">このマイパーツを削除</button>` : ""}
      </section>`;
  }

  // マイパーツのフォームに写真を入れる(ファイル・ネットの画像・貼り付けた画像)
  async function setFormPhoto(file) {
    if (!libForm) return;
    try {
      const form = libForm;
      const blob = await Library.resize(file, 2400); // ロゴの文字まで見えるよう大きめに残す
      const id = "ph" + Date.now().toString(36);
      await Library.putPhoto(id, blob);
      if (libForm !== form) return; // 写真の準備中にフォームを閉じた
      if (libForm.photoId) Library.deletePhoto(libForm.photoId);
      libForm.photoId = id;
      libForm.decal = null; // 写真が変わったら位置合わせもやり直し
      libForm.web = null;
      photoUrls[id] = URL.createObjectURL(blob);
      // フレームの写真なら、色を拾ってフレームの色にする
      if (libForm.slot === "frame") libForm.color = await Library.dominantColor(blob).catch(() => null);
    } catch (err) {
      alert("写真を保存できませんでした");
      return renderPanel();
    }
    renderPanel();
    // ロゴ・塗装を3Dに貼れる部位なら、そのまま位置合わせへ
    if (DECAL_SLOTS.includes(libForm.slot)) return startDecal();
  }

  // ---------- ネットから写真を探す ----------
  const webQuery = (f) => [f.brand, f.model, f.year].map((x) => String(x || "").trim()).filter(Boolean).join(" ");

  // Wikimedia Commons(自由に使える写真の集まり)から探す
  async function searchWebPhotos() {
    const f = libForm;
    const q = webQuery(f);
    if (!q) return alert("先にメーカーかモデル名を入力してください");
    f.web = { status: "loading", q, items: [] };
    renderPanel();
    try {
      const url =
        "https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrlimit=12" +
        "&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=320&gsrsearch=" +
        encodeURIComponent(q + " filetype:bitmap");
      const data = await (await fetch(url)).json();
      const pages = Object.values((data.query && data.query.pages) || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
      const strip = (h) => String(h || "").replace(/<[^>]*>/g, "").trim();
      f.web.items = pages
        .map((p) => p.imageinfo && p.imageinfo[0])
        .filter((ii) => ii && ii.thumburl)
        .map((ii) => ({
          thumb: ii.thumburl,
          url: ii.url,
          page: ii.descriptionurl,
          credit: [strip(ii.extmetadata && ii.extmetadata.Artist && ii.extmetadata.Artist.value), strip(ii.extmetadata && ii.extmetadata.LicenseShortName && ii.extmetadata.LicenseShortName.value)].filter(Boolean).join(" / "),
        }));
      f.web.status = f.web.items.length ? "ok" : "none";
    } catch (e) {
      f.web.status = "error";
    }
    if (libForm === f) renderPanel();
  }

  // 画像のURLから取り込む。そのまま読めなければ、画像の中継サービス(wsrv.nl)を通す
  async function photoFromUrl(url) {
    const tryFetch = async (u) => {
      const res = await fetch(u, { mode: "cors" });
      if (!res.ok) throw new Error(res.status);
      const b = await res.blob();
      if (!/^image\//.test(b.type)) throw new Error("not image");
      return b;
    };
    let blob;
    try {
      blob = await tryFetch(url);
    } catch (e) {
      blob = await tryFetch("https://wsrv.nl/?output=jpg&w=2400&url=" + encodeURIComponent(url.replace(/^https?:\/\//, "")));
    }
    return setFormPhoto(blob);
  }

  function webPhotoHtml(f) {
    const q = webQuery(f);
    const g = "https://www.google.com/search?tbm=isch&q=" + encodeURIComponent(q || Parts.slotName(f.slot));
    const w = f.web;
    return `<div class="g-web">
      <div class="g-web-btns">
        <button class="btn sub" id="lf-web">🔎 ネットで写真を探す</button>
        <button class="btn sub" id="lf-url">🌐 画像のURLから</button>
        <button class="btn sub" id="lf-clip">📋 コピーした画像を貼る</button>
      </div>
      <p class="muted small">見つからないときは <a href="${g}" target="_blank" rel="noopener">Google画像検索</a> で、横から撮った写真を長押し(右クリック)→「画像をコピー」してから「📋 コピーした画像を貼る」を押してください。メーカーの商品ページの画像も同じように使えます(個人で見る用途に)。</p>
      ${
        w
          ? w.status === "loading"
            ? `<p class="small">「${esc(w.q)}」を探しています…</p>`
            : w.status === "error"
              ? `<p class="notice warn small">検索できませんでした。通信状況を確かめてください</p>`
              : w.status === "none"
                ? `<p class="small">「${esc(w.q)}」の自由に使える写真は見つかりませんでした。上の Google画像検索を使ってください</p>`
                : `<p class="small">Wikimedia Commons の写真(自由に使えるもの)。タップで取り込みます</p>
                   <div class="g-web-grid">${w.items
                     .map((it, i) => `<button class="g-web-item" data-web-pick="${i}"><img src="${esc(it.thumb)}" alt="" loading="lazy" /><small>${esc(it.credit || "")}</small></button>`)
                     .join("")}</div>`
          : ""
      }
    </div>`;
  }

  // 写真のデザインを3Dに貼る: 写真の上で基準の点をタップする
  async function startDecal() {
    const f = libForm;
    let url = photoUrls[f.photoId];
    if (!url) {
      const blob = await Library.getPhoto(f.photoId).catch(() => null);
      if (!blob) return alert("写真を読み込めませんでした");
      url = photoUrls[f.photoId] = URL.createObjectURL(blob);
    }
    if (f.slot === "frame") {
      // 写真に重ねて見せる3Dのフレームの線(今のバイクのジオメトリで)
      const bk = Fit.compute(Object.assign(input(G.active), { geo: Object.assign({}, B().geo, specGeo(f)) }), G.body, { coarse: true }).bike;
      const o = { x: 0, y: 0 };
      const outline = [
        [bk.rearAxle, o], [o, bk.stTop], [bk.stTop, bk.rearAxle], [o, bk.htBot], [bk.htBot, bk.htTop], [bk.htTop, bk.stTop], [bk.htBot, bk.frontAxle],
      ];
      // 位置合わせの点の見当: 写真いっぱいに、右向きのバイクが横から写っているとして置く
      const guess = (w, h) => {
        const left = bk.rearAxle.x - bk.R, right = bk.frontAxle.x + bk.R;
        const top = Math.max(bk.htTop.y, bk.stTop.y) + 0.05, bottom = bk.rearAxle.y - bk.R;
        const sc = Math.min((w * 0.9) / (right - left), (h * 0.9) / (top - bottom));
        const ox = w / 2 - ((left + right) / 2) * sc, oy = h / 2 + ((top + bottom) / 2) * sc;
        const P = (q) => ({ x: ox + q.x * sc, y: oy - q.y * sc });
        return { rearAxle: P(bk.rearAxle), bb: P(o), htTop: P(bk.htTop) };
      };
      Measure.open("frameAlign", {
        imageUrl: url,
        points: (f.decal && f.decal.pts) || guess,
        guessed: !f.decal,
        anchors: { rearAxle: bk.rearAxle, bb: o, htTop: bk.htTop },
        outline,
        circles: [Object.assign({ r: bk.R }, bk.rearAxle), Object.assign({ r: bk.R }, bk.frontAxle)],
        onDone: (res) => {
          libForm.decal = { kind: "frame", pts: res.pts, w: res.w, h: res.h };
          // 3Dのフレーム(と車輪)が写真からはみ出していないか
          const m = Measure.affine3([bk.rearAxle, o, bk.htTop], [res.pts.rearAxle, res.pts.bb, res.pts.htTop]);
          const pts = [bk.rearAxle, bk.frontAxle, bk.htTop, bk.stTop, o];
          const out = m && pts.some((q) => {
            const x = m[0] * q.x + m[1] * q.y + m[2], y = m[3] * q.x + m[4] * q.y + m[5];
            return x < 0 || y < 0 || x > res.w || y > res.h;
          });
          libForm.decalNote = out ? "フレームの一部が写真からはみ出しています。はみ出した所は写真の端の色になります。フレーム全体が写った写真がおすすめです。" : "";
          finishDecal();
        },
      });
    } else if (f.slot !== "wheels") {
      const kind = f.slot === "saddle" ? "saddle" : "bar";
      Measure.open(kind === "saddle" ? "saddleAlign" : "barAlign", {
        imageUrl: url,
        points:
          (f.decal && f.decal.pts) ||
          ((w, h) => (kind === "saddle" ? { nose: { x: w / 2, y: h * 0.1 }, tail: { x: w / 2, y: h * 0.9 } } : { barL: { x: w * 0.22, y: h * 0.72 }, barR: { x: w * 0.78, y: h * 0.72 } })),
        guessed: !f.decal,
        onDone: (res) => {
          libForm.decal = { kind, pts: res.pts, w: res.w, h: res.h };
          libForm.decalNote = "";
          finishDecal();
        },
      });
    } else {
      Measure.open("wheelAlign", {
        imageUrl: url,
        points:
          (f.decal && f.decal.pts) ||
          ((w, h) =>
            // 横長ならバイク全体の写真とみて後輪、正方形に近ければホイールだけの写真とみて真ん中
            w > h * 1.3
              ? { hub: { x: w * 0.21, y: h * 0.62 }, rimEdge: { x: w * 0.21, y: h * 0.62 - w * 0.165 } }
              : { hub: { x: w / 2, y: h / 2 }, rimEdge: { x: w / 2, y: h / 2 - Math.min(w, h) * 0.38 } }),
        guessed: !f.decal,
        onDone: (res) => {
          libForm.decal = { kind: "wheel", pts: res.pts, w: res.w, h: res.h };
          const r = Math.hypot(res.pts.rimEdge.x - res.pts.hub.x, res.pts.rimEdge.y - res.pts.hub.y) * 1.1; // タイヤの外側まで
          const h = res.pts.hub;
          libForm.decalNote =
            h.x - r < 0 || h.y - r < 0 || h.x + r > res.w || h.y + r > res.h
              ? "ホイールの一部が写真からはみ出しています。はみ出した所は写真の端の色になります。ホイール全体が写った写真がおすすめです。"
              : "";
          finishDecal();
        },
      });
    }
  }

  // 位置合わせが終わったら、そのまま保存して3Dに貼る(保存し忘れでロゴが出ないのを防ぐ)
  function finishDecal() {
    const f = libForm;
    if (!f || !(String(f.brand || "").trim() || String(f.model || "").trim())) return renderPanel();
    const note = f.decalNote;
    // どのバイクにも付いていなければ、いま見ているバイクに付ける
    const attached = f.id && Object.values(G.builds).some((b) => b.parts[f.slot] && b.parts[f.slot].libId === f.id);
    saveLibForm(attached ? null : G.active);
    if (note) alert(note);
  }

  // フォームに入っているジオメトリ(m)
  function specGeo(f) {
    const out = {};
    for (const sp of Library.SPEC_FIELDS.frame) {
      const v = f.specs && f.specs[sp.k];
      if (sp.to && sp.to.startsWith("geo.") && v !== "" && v != null && !isNaN(+v)) out[sp.to.slice(4)] = +v * (sp.scale || 1);
    }
    return out;
  }

  // フォームの内容をマイパーツに保存する。target があればそのバイクに付ける
  function saveLibForm(target) {
    const f = libForm;
    if (!f.brand.trim() && !f.model.trim()) return alert("メーカーかモデル名を入力してください");
    const item = {
      id: f.id || "lib" + Date.now().toString(36),
      slot: f.slot,
      brand: f.brand.trim(),
      model: f.model.trim(),
      year: String(f.year || "").trim(),
      g: parseFloat(f.g) || 0,
      url: f.url.trim(),
      notes: f.notes.trim(),
      specs: f.specs,
      photoId: f.photoId || null,
      color: f.color || null,
      decal: f.photoId && f.decal ? f.decal : null,
    };
    const i = G.library.findIndex((x) => x.id === item.id);
    if (i >= 0) G.library[i] = item;
    else G.library.push(item);
    Library.syncAll(G, item);
    if (target) Library.apply(G.builds[target], item);
    libForm = null;
    selected = item.slot;
    changed();
    renderAll();
    if (has3D) View3D.highlight(selected, true);
  }

  function exportLibrary() {
    const data = JSON.stringify({ app: "ride-calorie", version: 1, library: G.library }, null, 2);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([data], { type: "application/json" }));
    a.download = "my-parts.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // 読み込んだパーツ表の確認画面
  function importHtml() {
    const r = importRev;
    if (r.status) return `<section class="card g-libform"><h2>パーツ表を読み込み中</h2><p>${esc(r.status)}</p></section>`;
    const sum = r.rows.filter((x) => x.include).reduce((a, x) => a + (+x.g || 0), 0);
    const total = r.totals.length ? r.totals.reduce((a, t) => (t.g > a.g ? t : a)) : null;
    const slots = Parts.SLOTS.map((sl) => [sl.id, sl.name]);
    const covered = new Set(r.rows.filter((x) => x.include).map((x) => x.slot));
    return `
      <section class="card g-libform" id="import-rev">
        <h2>読み込んだパーツ <span class="g-total">${r.rows.length}件</span></h2>
        <p class="muted small">部位は名前から推定しています。違っていたら直してください。チェックを外した行は登録しません。</p>
        <div class="g-imp">
          ${r.rows
            .map(
              (x, i) => `
            <div class="g-imp-row ${x.include ? "" : "off"}">
              <input type="checkbox" data-imp="include" data-i="${i}" ${x.include ? "checked" : ""} />
              <div class="g-imp-main">
                <input type="text" data-imp="name" data-i="${i}" value="${esc(x.name)}" />
                <div class="g-imp-sub">
                  <select data-imp="slot" data-i="${i}">${slots.map(([v, t]) => `<option value="${v}" ${v === x.slot ? "selected" : ""}>${t}</option>`).join("")}</select>
                  <span class="g-in"><input type="number" inputmode="decimal" data-imp="g" data-i="${i}" value="${x.g}" /><em>g</em></span>
                </div>
                ${x.note ? `<small>${esc(x.note)}</small>` : ""}
              </div>
            </div>`
            )
            .join("")}
        </div>
        <p class="g-imp-sum">合計 <b>${sum.toLocaleString()}g</b>${
          total ? `(表の「${esc(total.name)}」${total.g.toLocaleString()}g ${Math.abs(total.g - sum) < 2 ? "と一致 ✓" : `と${(sum - total.g).toLocaleString()}g違います`})` : ""
        }</p>
        <label class="check"><input type="checkbox" id="imp-unmount" ${covered.size >= 8 ? "checked" : ""} /><span>表にない部位は外す<small>表がバイク全体のパーツなら、表にない部位(目安のパーツ)を重さに入れないようにします</small></span></label>
        <button class="btn start" id="imp-apply" data-target="current">マイパーツに登録して装着済みに反映</button>
        <div class="g-row">
          <button class="btn sub" id="imp-apply-next" data-target="next">NEWに反映</button>
          <button class="btn sub" id="imp-only">登録だけする</button>
          <button class="btn sub" id="imp-cancel">やめる</button>
        </div>
      </section>`;
  }

  function startImportText(text) {
    const r = Importer.parse(text);
    if (!r.rows.length) {
      importRev = null;
      renderPanel();
      return alert("パーツ名と重さ(数字)の並んだ行が見つかりませんでした");
    }
    importRev = r;
    pasteOpen = false;
    renderPanel();
    const el2 = document.getElementById("import-rev");
    if (el2) el2.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function startImportImage(file) {
    importRev = { rows: [], totals: [], status: "写真の文字を読み取っています…(初回は文字認識のデータを読み込むので、少し時間がかかります)" };
    renderPanel();
    try {
      const text = await Importer.ocr(file, (p) => {
        importRev.status = `写真の文字を読み取っています… ${Math.round(p * 100)}%`;
        const card = document.querySelector(".g-libform p");
        if (card) card.textContent = importRev.status;
      });
      startImportText(text);
    } catch (e) {
      importRev = null;
      renderPanel();
      alert("写真の文字を読み取れませんでした。通信状況を確認するか、表をコピーして「表を貼り付ける」から読み込んでください");
    }
  }

  // 確認した行をマイパーツに登録し、target のバイクに反映する
  function applyImport(target, unmountMissing) {
    const rows = importRev.rows.filter((x) => x.include && x.name.trim());
    const items = rows.map((x, i) => ({
      id: "lib" + Date.now().toString(36) + i,
      slot: x.slot,
      brand: "",
      model: x.name.trim(),
      year: "",
      g: +x.g || 0,
      url: "",
      notes: x.note || "",
      specs: Importer.attrsFrom(x.slot, x.name + " " + (x.note || "")),
      photoId: null,
    }));
    G.library.push(...items);
    if (target) {
      const b = G.builds[target];
      const bySlot = {};
      for (const it of items) (bySlot[it.slot] = bySlot[it.slot] || []).push(it);
      for (const [slot, list] of Object.entries(bySlot)) {
        if (list.length === 1) Library.apply(b, list[0]);
        else {
          // 同じ部位が複数あれば(クランク+BB+…など)、まとめて1つのパーツにする
          const prev = b.parts[slot] || {};
          const attrs = Object.assign({}, prev.attrs || {});
          for (const it of list) Object.assign(attrs, it.specs);
          b.parts[slot] = {
            name: list.length > 2 ? `${list[0].model}ほか${list.length - 1}点` : list.map((x) => x.model).join("+"),
            g: list.reduce((a, x) => a + x.g, 0),
            attrs,
            components: list.map((x) => ({ libId: x.id, name: x.model, g: x.g })),
            mounted: true,
          };
        }
      }
      // 一体型ハンドルならステムは0g
      const bar = b.parts.handlebar;
      if (bar && bar.attrs && bar.attrs.type === "integrated" && !bySlot.stem) b.parts.stem = { name: "(一体型ハンドルに含む)", g: 0, mounted: true };
      if (unmountMissing) {
        for (const sl of Parts.SLOTS) {
          if (!bySlot[sl.id] && b.parts[sl.id] && !(sl.id === "stem" && bar && bar.attrs && bar.attrs.type === "integrated")) b.parts[sl.id].mounted = false;
        }
      }
      G.active = target;
    }
    importRev = null;
    changed();
    renderAll();
    alert(`${items.length}件のパーツをマイパーツに登録しました${target ? `(${target === "current" ? "装着済み" : "NEW"}に反映)` : ""}`);
  }

  async function importLibrary(file) {
    const name = (file.name || "").toLowerCase();
    if (/^image\//.test(file.type) || /\.(jpe?g|png)$/.test(name)) return startImportImage(file);
    if (!/\.json$/.test(name) && file.type !== "application/json") return startImportText(await file.text());
    try {
      const data = JSON.parse(await file.text());
      const list = Array.isArray(data.library) ? data.library : [];
      let n = 0;
      for (const it of list) {
        if (!it || !it.id || !it.slot || !Parts.SLOTS.some((s) => s.id === it.slot)) continue;
        // 写真はファイルに含まれないので、この端末にある同じマイパーツの写真は残す
        const i = G.library.findIndex((x) => x.id === it.id);
        it.photoId = i >= 0 ? G.library[i].photoId || null : null;
        if (i >= 0) G.library[i] = it;
        else G.library.push(it);
        Library.syncAll(G, it);
        n++;
      }
      changed();
      renderPanel();
      alert(`${n}件のマイパーツを読み込みました`);
    } catch (e) {
      alert("読み込めませんでした。書き出したファイルを選んでください");
    }
  }

  // 数値入力。scale は保存値→表示値(m→mmなら1000)
  function num(path, label, value, unit, step = 1, scale = 1, min, max) {
    // 体の寸法の 0 は「身長から自動で計算」なので、空欄にして「自動」と表示する
    const blank = path.startsWith("body.") && !value;
    const shown = blank ? "" : Math.round(value * scale * 10) / 10;
    return `<label class="g-field"><span>${label}</span><span class="g-in"><input type="number" inputmode="decimal" data-path="${path}" data-scale="${scale}" value="${shown}" ${blank ? 'placeholder="自動"' : ""} step="${step}" ${min != null ? `min="${min}"` : ""} ${max != null ? `max="${max}"` : ""} /><em>${unit}</em></span></label>`;
  }

  function sel(path, label, value, options) {
    return `<label class="g-field"><span>${label}</span><select data-path="${path}">${options
      .map(([v, t]) => `<option value="${v}" ${String(v) === String(value) ? "selected" : ""}>${t}</option>`)
      .join("")}</select></label>`;
  }

  function editor(id, noCat) {
    const b = B();
    const p = b.parts[id] || { name: "", g: 0, attrs: {} };
    const a = p.attrs || {};
    const presets = Parts.PRESETS[id] || [];
    const mine = G.library.filter((x) => x.slot === id);
    const linked = p.libId ? libItem(p.libId) : null;
    if (id === "stem" && barIntegrated(b))
      return `<p class="muted small">ハンドルが一体型(ステム込み)なので、ステムはハンドルの一部として3Dに表示し、重さもハンドルに含めています。ステムの長さ・角度は「フィッティング」で変えられます。単体のステムに替えるときは、ハンドルの形を「丸ハンドル」か「エアロ」にしてください。</p>`;
    let html = `
      ${
        linked
          ? `<div class="g-linked">${photoTag(linked.photoId)}<div><small>📘 マイパーツの数値を使っています</small><strong>${esc(Library.displayName(linked))}</strong></div><button class="link" data-lib-edit="${linked.id}">編集</button></div>`
          : ""
      }
      ${
        mine.length
          ? `<label class="g-field"><span>マイパーツから選ぶ</span><select data-lib-pick="${id}"><option value="">— 選ぶ —</option>${mine
              .map((x) => `<option value="${x.id}" ${x.id === p.libId ? "selected" : ""}>${esc(Library.displayName(x))}(${(+x.g || 0).toLocaleString()}g)</option>`)
              .join("")}</select></label>`
          : ""
      }
      ${
        p.components && p.components.length
          ? `<div class="g-comp"><small>内訳(${p.components.length}点)</small>${p.components.map((c) => `<div><span>${esc(c.name)}</span><b>${(+c.g).toLocaleString()}g</b></div>`).join("")}</div>`
          : ""
      }
      ${p.shop ? `<p class="small g-shopinfo">🏷️ ${esc(Catalog.priceText(Catalog.byId(p.shop.id) || { price: p.shop.price, used: p.shop.used }))}(目安)</p>` : ""}
      ${noCat ? "" : catalogHtml(id)}
      <button class="btn sub" data-lib-new="${id}">📘 公式データを入力してマイパーツに登録</button>
      <label class="g-field"><span>目安から選ぶ</span><select data-preset="${id}">
        <option value="">— 選ぶ —</option>
        ${presets.map((x, i) => `<option value="${i}">${esc(x.name)}(${x.g.toLocaleString()}g)</option>`).join("")}
      </select></label>
      <label class="g-field"><span>名前</span><input type="text" data-path="parts.${id}.name" value="${esc(p.name)}" maxlength="40" /></label>
      ${num(`parts.${id}.g`, "重さ", +p.g || 0, "g", 1)}`;
    if (id === "frame") {
      html += sel(`parts.frame.attrs.aero`, "形", a.aero || "round", [["round", "丸パイプ"], ["aero", "エアロ"]]);
      html += `<label class="g-field"><span>色</span><input type="color" data-path="color" value="${esc(b.color)}" /></label>`;
      html += `<p class="g-sub">ジオメトリ(メーカーのジオメトリ表の値)</p>`;
      html += num("geo.stack", "スタック", b.geo.stack, "mm", 1, 1000);
      html += num("geo.reach", "リーチ", b.geo.reach, "mm", 1, 1000);
      html += num("geo.headAngle", "ヘッド角", b.geo.headAngle, "°", 0.1);
      html += num("geo.headTube", "ヘッドチューブ長", b.geo.headTube, "mm", 1, 1000);
      html += num("geo.seatAngle", "シート角", b.geo.seatAngle, "°", 0.1);
      html += num("geo.seatTube", "シートチューブ長", b.geo.seatTube, "mm", 1, 1000);
      html += num("geo.chainstay", "チェーンステー長", b.geo.chainstay, "mm", 1, 1000);
      html += num("geo.bbDrop", "BBドロップ", b.geo.bbDrop, "mm", 1, 1000);
      html += num("geo.forkOffset", "フォークオフセット", b.geo.forkOffset, "mm", 1, 1000);
    }
    if (id === "wheels") {
      html += num(`parts.wheels.attrs.rimFront`, "前のリム高", a.rimFront || 25, "mm");
      html += num(`parts.wheels.attrs.rimRear`, "後ろのリム高", a.rimRear || 25, "mm");
      html += sel(`parts.wheels.attrs.discRear`, "後輪ディスク", a.discRear ? "1" : "", [["", "いいえ"], ["1", "はい"]]);
    }
    if (id === "tires") html += num(`parts.tires.attrs.width`, "タイヤ幅", a.width || 28, "mm");
    if (id === "handlebar") {
      html += sel(`parts.handlebar.attrs.type`, "形", a.type || "round", [["round", "丸ハンドル"], ["aero", "エアロ(平たい上部)"], ["integrated", "一体型(ステム込み)"]]);
      html += num("pos.barWidth", "幅(芯-芯)", b.pos.barWidth, "mm", 10, 1000);
      html += num("pos.barReach", "リーチ", b.pos.barReach, "mm", 5, 1000);
      html += num("pos.barDrop", "ドロップ", b.pos.barDrop, "mm", 5, 1000);
    }
    if (id === "stem") {
      html += num("pos.stemLength", "長さ", b.pos.stemLength, "mm", 10, 1000);
      html += sel("pos.stemAngle", "角度", b.pos.stemAngle, [-17, -10, -8, -6, 0, 6, 8, 10, 17].map((x) => [x, (x > 0 ? "+" : "") + x + "°"]));
      html += num("pos.spacers", "コラムスペーサー", b.pos.spacers, "mm", 5, 1000);
    }
    if (id === "groupset") html += sel("pos.crank", "クランク長", b.pos.crank, [0.16, 0.165, 0.17, 0.1725, 0.175].map((x) => [x, (x * 1000).toFixed(1).replace(".0", "") + "mm"]));
    if (id === "saddle" || id === "seatpost") {
      html += num("pos.saddleHeight", "サドル高(BB中心〜上面)", b.pos.saddleHeight, "mm", 5, 1000);
      html += num("pos.saddleSetback", "前後位置(+で前)", b.pos.saddleSetback, "mm", 5, 1000);
    }
    if (id === "cages") html += sel(`parts.cages.attrs.bottles`, "ボトル", a.bottles != null ? a.bottles : 1, [[0, "なし"], [1, "1本"], [2, "2本"]]);
    if (id === "accessories") html += sel(`parts.accessories.attrs.extras`, "付けている物の数", a.extras || 0, [[0, "なし"], [1, "1つ"], [2, "2つ"], [3, "3つ以上"]]);
    return html;
  }

  // ---------- フィッティング ----------
  // 実際のバイクで2か所を測って、アプリの計算をそれに合わせる(フレームの形の違い・ハンドルの形の分を吸収する)
  function calibHtml(b) {
    const m = Fit.saddleToHood(b.geo, b.pos);
    const p = b.pos;
    const done = !!(p.reachAdj || p.dropAdj);
    return `<details class="g-more g-calib" ${done ? "" : "open"}>
      <summary>📏 実測で合わせる(精度アップ)${done ? " ・合わせ済み" : ""}</summary>
      <p class="small">アプリはフレームの形を一般的なロードバイクで仮定しています。エスケープR3は形が違うので、メジャーで次の2つを測って入れると、上体や肩の角度がずっと正確になります。</p>
      <ol class="small g-calib-how"><li><b>サドル先端〜ブラケット</b>: サドルの先端から、ブレーキレバーのゴム(フード)の上の真ん中まで、まっすぐ測る</li><li><b>落差</b>: 床からサドル上面までの高さ − 床からフードの上面までの高さ(ハンドルの方が低ければプラス)</li></ol>
      ${num("pos.measDist", "サドル先端〜ブラケット", p.measDist || 0, "mm", 5, 1000)}
      ${num("pos.measDrop", "落差(サドル − ブラケット)", p.measDrop || 0, "mm", 5, 1000)}
      <p class="muted small">いまのアプリの計算: 距離 ${mm(m.dist)}mm・落差 ${mm(m.drop)}mm${p.reachAdj || p.dropAdj ? `(補正: 前後 ${mm(p.reachAdj || 0) >= 0 ? "+" : ""}${mm(p.reachAdj || 0)}mm・高さ ${mm(-(p.dropAdj || 0)) >= 0 ? "+" : ""}${mm(-(p.dropAdj || 0))}mm)` : ""}</p>
      <div class="g-row"><button class="btn sub" id="calib">この実測に合わせる</button>${p.reachAdj || p.dropAdj ? `<button class="link" id="calib-reset">補正を外す</button>` : ""}</div>
    </details>`;
  }

  function fitPanel() {
    const b = B();
    const r = calc().fit;
    const tg = Fit.targets(G.body, G.goal);
    const body = G.body;
    const ang = r.angles;
    const row = (k, val, unit, fmtv) => {
      const t = tg[k];
      const j = Fit.judge(val, t);
      const range = k === "kops" ? `${mm(t.ok[0])}〜+${mm(t.ok[1])}mm` : t.ok[1] >= 180 ? `${t.ok[0]}°以上` : `${t.ok[0]}〜${t.ok[1]}°`;
      return `<tr class="${j}"><td><i></i>${t.label}</td><td>${fmtv(val)}${unit}</td><td>${range}</td></tr>`;
    };
    const cm = (k, label, val) => num(`body.${k}`, label, val || 0, "cm", 0.5, 100);
    const sug = suggestion;
    // 診断: 目安の範囲(緑の帯)に対して、いまの値(白い印)がどこにあるかを横棒で見せる
    const SPAN = { kneeExt: [125, 165], kneeTop: [55, 100], hip: [30, 90], torso: [20, 70], shoulder: [55, 120], kops: [-0.045, 0.045] };
    const ADV = {
      kneeExt: ["サドルが低めです。サドルを少し上げると、膝が楽に伸びます", "サドルが高めです。サドルを少し下げると、腰が左右に揺れにくくなります"],
      kneeTop: ["ペダルが上に来たとき、膝が深く曲がりすぎています。サドルを少し上げるか、後ろへ", ""],
      hip: ["股関節が詰まっています。ハンドルを上げる(スペーサーを足す)か近づけると、腰が楽になります", ""],
      torso: ["前傾が深めです。ハンドルを高く・近くすると、乗った後の腰の張りが減ります", "上体が起きています。楽ですが、向かい風では少し不利です"],
      shoulder: ["ハンドルが近めです。腕が詰まるなら、ステムを長くするかサドルを後ろへ", "ハンドルが遠めです。ステムを短くするか、リーチの短いハンドルに"],
      kops: ["膝がペダル軸より後ろです。サドルを少し前へ", "膝がペダル軸より前です。サドルを少し後ろへ"],
    };
    const keys = ["kneeExt", "kneeTop", "hip", "torso", "shoulder", "kops"];
    const advice = [];
    const gauge = (k) => {
      const t = tg[k], val = ang[k], sp = SPAN[k];
      const j = Fit.judge(val, t);
      const pc = (x) => Math.max(0, Math.min(100, ((x - sp[0]) / (sp[1] - sp[0])) * 100));
      const okL = pc(t.ok[0]), okR = pc(Math.min(t.ok[1], sp[1]));
      if (j !== "ok") {
        const msg = ADV[k][val < t.ok[0] ? 0 : 1];
        if (msg) advice.push([j, msg]);
      }
      const txt = k === "kops" ? (val >= 0 ? "+" : "") + mm(val) + "mm" : val.toFixed(0) + "°";
      const range = k === "kops" ? `${mm(t.ok[0])}〜+${mm(t.ok[1])}mm` : t.ok[1] >= 180 ? `${t.ok[0]}°以上` : `${t.ok[0]}〜${t.ok[1]}°`;
      return `<div class="fg-row ${j}"><div class="fg-head"><span>${t.label}</span><b>${txt}</b><em>${j === "ok" ? "OK" : j === "warn" ? "注意" : "要調整"}</em></div>
        <div class="fg-bar"><i class="fg-ok" style="left:${okL.toFixed(1)}%;width:${(okR - okL).toFixed(1)}%"></i><i class="fg-pin" style="left:${pc(val).toFixed(1)}%"></i></div>
        <small>目安 ${range}</small></div>`;
    };
    const gauges = keys.map(gauge).join("");
    const okCount = keys.filter((k) => Fit.judge(ang[k], tg[k]) === "ok").length;
    const diag = `
      <section class="card fg">
        <h2>🩺 いまのポジション診断 <span class="g-total">${okCount}/${keys.length} OK</span></h2>
        ${ang.reachGap > 0 ? `<p class="notice warn">ハンドルが遠く、腕が届きません(約${mm(ang.reachGap)}mm)。ステムを短くするか、肘の曲げを小さくしてください。</p>` : ""}
        ${r.pose.legs.R.reachable ? "" : `<p class="notice warn">サドルが高すぎて、ペダルに足が届いていません。</p>`}
        ${advice.length ? `<ul class="fg-adv">${advice.map(([j, m]) => `<li class="${j}">${m}</li>`).join("")}</ul>` : `<p class="fg-good">全部の角度が目安の中です。</p>`}
        <div class="fg-grid">${gauges}</div>
        <p class="muted small">緑の帯が目安、白い印がいまの値。目安は一般的なロードバイクのフィッティングの考え方(${body.backPain ? "腰痛ありの設定" : "腰痛なしの設定"})です。${b.pos.reachAdj || b.pos.dropAdj ? "" : "「実測で合わせる」をまだしていないので、上体と肩の角度はずれている可能性があります。"}</p>
      </section>`;
    return `
      ${diag}
      <section class="card">
        <h2>自動で調整</h2>
        ${sel("goal", "優先すること", G.goal, [["comfort", "楽さ・腰へのやさしさ"], ["balance", "バランス"], ["aero", "速さ(空気抵抗)"]])}
        <button class="btn start" id="optimize">🔧 最適なポジションを探す</button>
        ${
          sug
            ? `<div class="g-sug">
                ${sug.changes.length ? `<ul>${sug.changes.map((c) => `<li>${c}</li>`).join("")}</ul>` : `<p>今のポジションが、目安にいちばん近い状態です。</p>`}
                <p class="muted small">調整後: 上体 ${sug.after.angles.torso.toFixed(0)}°・股関節 ${sug.after.angles.hip.toFixed(0)}°・膝 ${sug.after.angles.kneeExt.toFixed(0)}°・CdA ${sug.after.cda.total.toFixed(3)}</p>
                ${sug.changes.length ? `<div class="g-row"><button class="btn sub" id="apply-sug">このバイクに反映</button><button class="btn sub" id="apply-sug-next">NEWに反映して比べる</button></div>` : ""}
              </div>`
            : ""
        }
      </section>
      <section class="card">
        <h2>ポジション(${B() === G.builds.current ? "装着済み" : "NEW"})</h2>
        ${num("pos.saddleHeight", "サドル高(BB中心〜上面)", b.pos.saddleHeight, "mm", 5, 1000)}
        ${num("pos.saddleSetback", "サドル前後(+で前)", b.pos.saddleSetback, "mm", 5, 1000)}
        ${num("pos.spacers", "コラムスペーサー", b.pos.spacers, "mm", 5, 1000)}
        ${num("pos.stemLength", "ステム長", b.pos.stemLength, "mm", 10, 1000)}
        ${sel("pos.stemAngle", "ステム角度", b.pos.stemAngle, [-17, -10, -8, -6, 0, 6, 8, 10, 17].map((x) => [x, (x > 0 ? "+" : "") + x + "°"]))}
        ${sel("pos.hands", "持つ位置", b.pos.hands, [["tops", "上ハンドル"], ["hoods", "ブラケット"], ["drops", "下ハンドル"]])}
        ${num("pos.elbow", "肘の曲げ", b.pos.elbow, "°", 5)}
        ${calibHtml(b)}
      </section>
      <details class="card g-fold-card" ${body.inseam ? "" : "open"}><summary>🧍 体の寸法</summary>
        
        <p class="muted small">空欄(0)は身長から一般的な比率で計算します。測れる所だけ入れればOKです。</p>
        ${cm("height", "身長", body.height)}
        ${num("body.weight", "体重", body.weight, "kg", 0.1)}
        ${cm("inseam", "股下", body.inseam)}
        ${cm("sitting", "座高", body.sitting)}
        ${cm("arm", "腕の長さ(肩先〜手首)", body.arm)}
        ${cm("shoulder", "肩幅(肩先〜肩先)", body.shoulder)}
        ${cm("foot", "足のサイズ", body.foot)}
        ${sel("body.flex", "前屈", body.flex, [["stiff", "床に手が届かない"], ["normal", "指先が床に届く"], ["soft", "手のひらが床につく"]])}
        ${sel("body.backPainType", "腰痛", body.backPain ? body.backPainType || "during" : "", [["", "なし"], ["after", "乗った後に腰が張る"], ["during", "乗っている途中で腰が痛い"], ["upper", "背中の上〜首・肩がつらい"]])}
        <details class="g-more" ${body.thighLen || body.thighCirc ? "open" : ""}>
          <summary>各部の長さと太さ(写真で測った値・メジャーで測った値)</summary>
          <p class="muted small">長さは「立った写真で測る」で自動で入ります。太さはメジャーで測った周囲の長さを入れると、3Dの体の形と空気抵抗の計算が正確になります。</p>
          ${cm("thighLen", "太もも(股関節〜膝)", body.thighLen)}
          ${cm("shankLen", "すね(膝〜くるぶし)", body.shankLen)}
          ${cm("torsoLen", "胴(股関節〜肩)", body.torsoLen)}
          ${cm("upperArmLen", "上腕(肩〜肘)", body.upperArmLen)}
          ${cm("forearmLen", "前腕(肘〜手首)", body.forearmLen)}
          ${cm("thighCirc", "太もも周り(いちばん太い所)", body.thighCirc)}
          ${cm("calfCirc", "ふくらはぎ周り", body.calfCirc)}
          ${cm("chest", "胸囲", body.chest)}
          ${cm("waist", "ウエスト", body.waist)}
          ${cm("armCirc", "二の腕周り", body.armCirc)}
        </details>
      </details>
      <details class="card g-fold-card"><summary>📸 写真で測る</summary>${measureCard()}</details>`;
  }

  // ---------- 写真で測る ----------
  const CRANKS = [
    [180, "一番下(6時)"],
    [90, "前(3時)"],
    [0, "一番上(12時)"],
    [270, "後ろ(9時)"],
  ];

  function measureCard() {
    const m = G.measure || {};
    const st = m.standing;
    const rd = m.riding;
    let standingHtml = "";
    if (st) {
      const rows = [
        ["inseam", "股下"],
        ["thighLen", "太もも"],
        ["shankLen", "すね"],
        ["torsoLen", "胴"],
        ["upperArmLen", "上腕"],
        ["forearmLen", "前腕"],
      ];
      standingHtml = `
        <p class="g-sub">立った写真の結果(${new Date(st.at).toLocaleDateString("ja-JP")})</p>
        <table class="g-table"><tr>${rows.map(([, l]) => `<th>${l}</th>`).join("")}</tr><tr>${rows
          .map(([k]) => `<td>${(st.values[k] * 100).toFixed(1)}cm</td>`)
          .join("")}</tr></table>
        <button class="btn sub" id="ms-apply">${st.applied ? "✓ 体の寸法に反映済み(もう一度反映する)" : "この長さを体の寸法に反映する"}</button>`;
    }
    let ridingHtml = "";
    if (rd) {
      const model = Fit.anglesAt(input(G.active), G.body, rd.crank);
      const tg = Fit.targets(G.body, G.goal);
      const rows = [
        ["knee", "膝", rd.crank === 180 ? tg.kneeExt : null],
        ["hip", "股関節", null],
        ["torso", "上体(水平から)", tg.torso],
        ["shoulder", "肩(胴と腕)", tg.shoulder],
        ["elbow", "肘の曲げ", null],
      ];
      const notes = [];
      const dk = rd.angles.knee - model.knee;
      if (Math.abs(dk) >= 4) notes.push(`膝の角度が、アプリの計算より${Math.abs(dk).toFixed(0)}°${dk > 0 ? "伸びて" : "曲がって"}います。サドル高の入力値か、体の寸法(股下・太もも・すね)を確かめてください。`);
      const dt = rd.angles.torso - model.torso;
      if (Math.abs(dt) >= 5) notes.push(`上体が、アプリの計算より${Math.abs(dt).toFixed(0)}°${dt > 0 ? "起きて" : "倒れて"}います。ハンドル周りの寸法か、肘の曲げ(写真では${rd.angles.elbow.toFixed(0)}°)を確かめてください。`);
      if (Math.abs(rd.angles.tilt) > 3) notes.push(`写真が${Math.abs(rd.angles.tilt).toFixed(0)}°傾いていましたが、前後の車軸を基準に補正しています。`);
      ridingHtml = `
        <p class="g-sub">乗った写真の結果(ペダル: ${CRANKS.find((c) => c[0] === rd.crank)[1]})</p>
        <table class="g-angles">
          <tr><th>項目</th><th>写真</th><th>アプリの計算</th><th>目安</th></tr>
          ${rows
            .map(([k, label, t]) => {
              const v = rd.angles[k];
              const j = t ? Fit.judge(v, t) : "";
              const range = t ? (t.ok[1] >= 180 ? `${t.ok[0]}°以上` : `${t.ok[0]}〜${t.ok[1]}°`) : "—";
              return `<tr class="${j}"><td>${t ? "<i></i>" : ""}${label}</td><td>${v.toFixed(0)}°</td><td>${model[k].toFixed(0)}°</td><td>${range}</td></tr>`;
            })
            .join("")}
        </table>
        ${notes.map((n) => `<p class="notice">${n}</p>`).join("")}
        ${rd.angles.elbow != null ? `<button class="btn sub" id="ms-elbow">写真の肘の曲げ(${rd.angles.elbow.toFixed(0)}°)をポジションに使う</button>` : ""}`;
    }
    return `
      <section class="card">
        <h2>📸 写真で測る</h2>
        <p class="muted small">写真の上で関節をタップすると、体の長さや、乗っているときの実際の角度を測れます。専門店の2Dフィッティングと同じ考え方です。</p>
        <button class="btn sub" id="ms-standing">🧍 立った写真で体の寸法を測る</button>
        ${standingHtml}
        <div class="g-row g-ms-ride">
          ${sel("measureCrank", "写真のペダルの位置", (rd && rd.crank) != null ? rd.crank : 180, CRANKS)}
        </div>
        <button class="btn sub" id="ms-riding">🚴 乗った写真で角度を測る</button>
        ${ridingHtml}
      </section>`;
  }

  function startMeasure(mode) {
    const crankSel = document.querySelector('[data-path="measureCrank"]');
    const crank = crankSel ? +crankSel.value : 180;
    Measure.open(mode, {
      height: G.body.height,
      onDone: (res) => {
        G.measure = G.measure || {};
        if (mode === "standing") G.measure.standing = { at: Date.now(), values: res, applied: false };
        else G.measure.riding = { at: Date.now(), crank, angles: res };
        save();
        renderPanel();
      },
    });
  }

  function runOptimize() {
    const before = Object.assign({}, Fit.DEFAULT_POS, B().pos);
    const o = Fit.optimize(input(G.active), G.body, G.goal);
    const changes = [];
    const lab = { saddleHeight: "サドル高", saddleSetback: "サドル前後", spacers: "コラムスペーサー", stemLength: "ステム長" };
    for (const k of Object.keys(lab)) {
      const d = mm(o.pos[k] - before[k]);
      if (d) changes.push(`${lab[k]}: ${mm(before[k])} → ${mm(o.pos[k])}mm(${d > 0 ? "+" : ""}${d})`);
    }
    if (o.pos.stemAngle !== before.stemAngle) changes.push(`ステム角度: ${before.stemAngle}° → ${o.pos.stemAngle}°`);
    suggestion = { pos: o.pos, after: o.result, changes };
  }

  // ---------- 空力 ----------
  function aeroPanel() {
    const c = calc();
    const fit = c.fit;
    const parts = Fit.bikeCdaParts(Parts.aeroOf(B().parts));
    const items = [
      ["体(ライダー)", fit.cda.rider],
      ["フレーム・フォーク", parts.frame],
      ["ホイール", parts.wheels],
      ["ハンドル・ケーブル", parts.bar],
      ["タイヤ(太さ)", parts.tires],
      ["ボトル・その他", parts.others],
    ];
    const max = Math.max(...items.map((x) => x[1]));
    const pw = (kmh) => Math.round((Fit.performance(fit.cda.total, G.body.weight + c.bikeKg, c.rot).watts30 / Math.pow(30 / 3.6, 1)) * 0); // 未使用
    void pw;
    const g = 9.81;
    const mass = G.body.weight + c.bikeKg;
    const power = (kmh) => Math.round(((kmh / 3.6) * mass * g * 0.005 + 0.5 * 1.2 * fit.cda.total * Math.pow(kmh / 3.6, 3)) / 0.976);
    return `
      <section class="card">
        <h2>空気抵抗 CdA <span class="g-total">${fit.cda.total.toFixed(3)} m²</span></h2>
        <div class="g-bars">${items
          .map(([n, v]) => `<div class="g-bar"><span>${n}</span><div><i style="width:${Math.max(2, (v / max) * 100)}%"></i></div><b>${v.toFixed(3)}</b></div>`)
          .join("")}</div>
        <p class="muted small">体の空気抵抗は、3Dモデルを正面から見た面積(前面投影面積)に、姿勢に応じた係数を掛けて計算しています。機材は一般的な風洞試験の傾向から決めた目安です。流体計算(CFD)ではなく推定値です。</p>
      </section>
      <section class="card">
        <h2>正面から見た面積 <span class="g-total">${fit.frontal.area.toFixed(3)} m²</span></h2>
        <canvas id="silhouette" class="g-sil" width="260" height="300"></canvas>
        <div class="g-row g-chips">
          ${[["tops", "上ハン"], ["hoods", "ブラケット"], ["drops", "下ハン"]].map(([v, t]) => `<button class="chip ${B().pos.hands === v ? "on" : ""}" data-hands="${v}">${t}</button>`).join("")}
        </div>
        ${num("pos.elbow", "肘の曲げ", B().pos.elbow, "°", 5)}
        <p class="muted small">上の3Dで「乗車」にして「流れ」を押すと、空気の流れのイメージを表示します(体に当たる所が赤)。</p>
      </section>
      <section class="card">
        <h2>速度と必要なパワー(平地・無風)</h2>
        <table class="g-table">
          <tr><th>速度</th>${[25, 30, 35, 40].map((v) => `<th>${v}km/h</th>`).join("")}</tr>
          <tr><td>パワー</td>${[25, 30, 35, 40].map((v) => `<td>${power(v)}W</td>`).join("")}</tr>
        </table>
      </section>`;
  }

  function drawSilhouette() {
    const cv = document.getElementById("silhouette");
    if (!cv) return;
    const fa = calc().fit.frontal;
    const ctx = cv.getContext("2d");
    const css = getComputedStyle(document.documentElement);
    ctx.clearRect(0, 0, cv.width, cv.height);
    const scale = Math.min(cv.width / (fa.nz * fa.cell + 0.1), cv.height / (fa.ny * fa.cell + 0.1));
    const ox = (cv.width - fa.nz * fa.cell * scale) / 2;
    const oy = cv.height - (cv.height - fa.ny * fa.cell * scale) / 2;
    ctx.fillStyle = css.getPropertyValue("--brand").trim() || "#0047ab";
    const px = Math.max(1, fa.cell * scale);
    for (let j = 0; j < fa.ny; j++) for (let i = 0; i < fa.nz; i++) if (fa.mask[j * fa.nz + i]) ctx.fillRect(ox + i * fa.cell * scale, oy - (j + 1) * fa.cell * scale, px + 0.5, px + 0.5);
    // 地面の線
    ctx.strokeStyle = css.getPropertyValue("--muted").trim() || "#888";
    ctx.beginPath();
    ctx.moveTo(10, oy + 2);
    ctx.lineTo(cv.width - 10, oy + 2);
    ctx.stroke();
  }

  // ---------- 比較 ----------
  function comparePanel() {
    const a = calc("current");
    const b = calc("next");
    const alts = altKeys().map((k) => ({ pl: ALT_PLANS.find((x) => x.key === k), r: calcBuild(G.builds[k]) }));
    const get = { kg: (r) => r.bikeKg, rot: (r) => r.rot, v: (r) => r.perf.speed200, com: (r) => r.perf.commute, climb: (r) => r.perf.climb, acc: (r) => r.perf.accel, torso: (r) => r.fit.angles.torso };
    const rows = [
      ["バイク重量", "kg", 2, "kg", true],
      ["ホイール外周の重さ", "rot", 2, "kg", true],
      ["200Wでの平地の速度", "v", 1, "km/h", false],
      ["平地11kmの時間(150W)", "com", 2, "分", true],
      ["5%の坂2km(250W)", "climb", 2, "分", true],
      ["0→30km/h加速(400W)", "acc", 2, "秒", true],
      ["上体の角度", "torso", 0, "°", null],
    ];
    const diffParts = Parts.SLOTS.filter((sl) => {
      const x = G.builds.current.parts[sl.id] || {};
      const y = G.builds.next.parts[sl.id] || {};
      return x.name !== y.name || x.g !== y.g || x.mounted !== y.mounted;
    });
    const best = (vals, low) => (low == null ? -1 : vals.indexOf(low ? Math.min(...vals.filter((v) => v != null)) : Math.max(...vals.filter((v) => v != null))));
    const cell = (v, d, u, on) => (v == null ? "<td>—</td>" : `<td class="${on ? "best" : ""}">${v.toFixed(d)}${u}</td>`);
    return `
      <section class="card g-cmp">
        <h2>マシン性能の比較(装着済み・NEW・乗り換え)</h2>
        <table class="g-table g-compare g-compare3">
          <tr><th>項目</th><th>装着済み</th><th>NEW<small>R3延命</small></th>${alts.map((x) => `<th>${esc(x.pl.short)}<small>乗り換え</small></th>`).join("")}</tr>
          ${rows
            .map(([n, k, d, u, low]) => {
              const vals = [a, b, ...alts.map((x) => x.r)].map(get[k]);
              const bi = best(vals, low);
              return `<tr><td>${n}</td>${vals.map((v, i) => cell(v, d, u, bi === i)).join("")}</tr>`;
            })
            .join("")}
          <tr><td>かかるお金(目安)</td><td>—</td><td>${Catalog.yen(upTotal("next"))}<small>中古パーツ</small></td>${alts.map((x) => `<td>${Catalog.yen(upTotal(x.pl.key))}<small>中古パーツ合計</small></td>`).join("")}</tr>
        </table>
        <p class="muted small">太字はいちばん良い値。体重${G.body.weight}kg+バイクで計算(速度・時間は平地または一定勾配・無風の理論値)。乗り換えのフレーム・ホイール・コンポの重さは年式で変わる目安です。乗り換えを選ぶと3Dとパーツ表でも中身を見られ、パーツの数字も書き換えられます。</p>
      </section>
      <details class="card g-fold-card g-tools" data-fold="manage" ${openFolds.has("manage") ? "open" : ""}><summary>🗂️ 構成の管理・違うパーツ<small>NEWを装着済みにする、コピー、走行計算に使う</small></summary>
      <section class="card">
        <h2>違うパーツ(装着済み → NEW)</h2>
        ${
          diffParts.length
            ? diffParts
                .map((s) => {
                  const x = G.builds.current.parts[s.id] || {};
                  const y = G.builds.next.parts[s.id] || {};
                  return `<div class="g-diff"><small>${s.name}</small><div>${esc(x.mounted === false ? "(取り外し中)" : x.name)} <b>${(+x.g || 0).toLocaleString()}g</b></div><div>→ ${esc(y.mounted === false ? "(取り外し中)" : y.name)} <b>${(+y.g || 0).toLocaleString()}g</b> ${delta(+x.g || 0, +y.g || 0, 0, "g", true)}</div></div>`;
                })
                .join("")
            : `<p class="muted">パーツは同じです。「NEW」に切り替えてパーツを変えると、ここで比べられます。</p>`
        }
      </section>
      <section class="card">
        <h2>構成の管理</h2>
        <button class="btn sub" id="copy-to-next">装着済みをNEWにコピー</button>
        <button class="btn sub" id="promote">NEWを装着済みにする(パーツ交換した)</button>
        <button class="btn start" id="use-ride">装着済みの重量と空気抵抗を走行計算に使う</button>
        <p class="muted small">走行計算に使うと、消費カロリーとパワーの計算で、バイクの重さ(${kgTxt(a.bikeKg)})と空気抵抗(CdA ${a.fit.cda.total.toFixed(3)})をこの値にします。${Store.profile.useGarage ? "(いまはガレージの値を使っています)" : ""}</p>
      </section></details>`;
  }

  // ---------- パネルの描画と操作 ----------
  // 選んだ部位に実物の写真があれば、3Dの上に写真のカードを出す(どのモデルか一目でわかるように)
  async function renderPartCard() {
    if (!has3D) return;
    let card = document.getElementById("partcard");
    const p = selected && tab === "parts" ? B().parts[selected] : null;
    const it = p && p.libId ? libItem(p.libId) : null;
    if (!it || !it.photoId) {
      if (card) card.remove();
      return;
    }
    let url = photoUrls[it.photoId];
    if (!url) {
      const blob = await Library.getPhoto(it.photoId).catch(() => null);
      if (!blob) return;
      url = photoUrls[it.photoId] = URL.createObjectURL(blob);
    }
    if (!card) {
      stage.insertAdjacentHTML("beforeend", `<div class="g-partcard" id="partcard"></div>`);
      card = document.getElementById("partcard");
    }
    card.innerHTML = `<img src="${url}" alt="" /><span>${esc(Library.displayName(it))}</span>`;
  }

  // ---------- おすすめパーツの写真 ----------
  // AIがあれば製品写真を探して出す(一度見つけたら覚えておく)。なければ画像検索へのリンク
  // メルカリの検索に使う商品名: 「(リムブレーキ)」「×2」などの補足を外して、ヒットしやすくする
  function mercariKeyword(name) {
    return String(name || "").replace(/[(（][^)）]*[)）]/g, " ").replace(/[×x]\s*2\b/gi, " ").replace(/\s+/g, " ").trim();
  }
  const mercariUrl = (name) => "https://jp.mercari.com/search?keyword=" + encodeURIComponent(mercariKeyword(name)) + "&status=on_sale";

  // おすすめパーツは、まずメルカリで探す(商品名を入れた状態で検索を開く)。AIで探した写真があれば小さく見せる
  function prodImg(it) {
    const c = AI.cachedImage(it.id);
    const img = c && c.url ? `<img src="${esc(c.url)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()" />` : "🛍️";
    return `<a class="g-prod mercari ${c && c.url ? "" : "empty"}" href="${esc(mercariUrl(it.name))}" target="_blank" rel="noopener">${img}<small>メルカリで探す</small></a>`;
  }

  // 画面に出ている「探しています」の写真を、ひとつずつ探す
  let finding = false;
  async function fillProdImgs() {
    if (finding || !AI.ready) return;
    finding = true;
    try {
      for (;;) {
        const el2 = document.querySelector("[data-find-img]");
        if (!el2) break;
        const it = Catalog.byId(el2.dataset.findImg);
        el2.removeAttribute("data-find-img");
        if (!it) continue;
        try {
          await AI.findImage(it.id, it.name);
        } catch (e) {
          break; // キーの間違い・通信できないときは、続けて探さない
        }
        document.querySelectorAll(`[data-prod="${it.id}"]`).forEach((x) => (x.innerHTML = x.classList.contains("g-pc-img") ? partPhoto(it) + `<label class="g-pc-ph" title="写真を付ける">📷<input type="file" accept="image/*" data-prod-photo="${it.id}" hidden /></label>` : prodImg(it)));
      }
    } finally {
      finding = false;
    }
  }

  // ---------- 店員さん ----------
  // 部位ごとの具体的なモデル(重さ・中古相場)
  function catalogHtml(id) {
    const hid = new Set(G.catalogHidden || []); // 図鑑から消したパーツは、候補にも出さない
    const list = Catalog.forSlot(id).filter((it) => !hid.has(it.id));
    if (!list.length) return "";
    const b = B();
    return `<details class="g-cat" ${G.active === "next" || cell ? "open" : ""}><summary>🏷️ 具体的なモデルから選ぶ(重さ・中古相場つき)</summary>
      ${list
        .map((it) => {
          const sv = Catalog.saving(b, it);
          const on = Catalog.installed(b, it);
          return `<div class="g-cat-row"><span data-prod="${it.id}">${prodImg(it)}</span><div class="g-cat-txt">${on ? "" : previewHtml(it)}<strong>${esc(it.name)}</strong><small>${it.kind === "swap" ? `${it.g.toLocaleString()}g` : it.deltaG ? `−${it.deltaG}g` : ""}${sv > 0 && it.kind === "swap" ? `(−${sv}g)` : ""}・${esc(Catalog.priceText(it))}</small><small class="muted">${esc(it.note)}</small></div>
            ${on ? `<span class="g-tag">付いています</span>` : `<button class="btn sub" data-cat-put="${it.id}">付ける</button>`}</div>`;
        })
        .join("")}
      <p class="muted small">重さは公称値などの目安、価格は2026年10月時点の目安です。中古は状態で大きく変わります。</p>
    </details>`;
  }

  function clerkState() {
    if (!G.clerk) G.clerk = { hearing: null, maint: {}, editing: true };
    if (!G.clerk.maint) G.clerk.maint = {};
    return G.clerk;
  }

  function clerkContext() {
    const c = clerkState();
    const cur = G.builds.current;
    const k = calc("current");
    const plan = c.hearing ? Clerk.plan(cur, c.hearing, G.body) : null;
    return {
      current: cur,
      body: G.body,
      rides: Store.rides,
      maint: c.maint,
      plan,
      torso: k.fit.angles.torso,
      integrated: barIntegrated(cur),
      bikeKg: k.bikeKg,
      nextKg: bikeGrams(G.builds.next) / 1000,
    };
  }

  // ---------- パーツ図鑑(写真・スペック・重さの差を見比べる。おすすめの相談はチャットで) ----------
  const catOpen = new Set(["wheels"]); // 開いているジャンル
  const CAT_TABS = [
    ["wheels", "ホイール"], ["tires", "タイヤ"], ["tubes", "チューブ"], ["saddle", "サドル"],
    ["seatpost", "シートポスト"], ["pedals", "ペダル"], ["groupset", "駆動系"], ["accessories", "小物"],
  ];
  const PHOTO_KEY = "cycling_prod_photos";
  let ownPhotos = {};
  try {
    ownPhotos = JSON.parse(localStorage.getItem(PHOTO_KEY)) || {};
  } catch (e) {}
  // 写真がないときの絵(部位ごと)
  const PART_SVG = {
    wheels: '<circle cx="50" cy="50" r="40" fill="none" stroke="currentColor" stroke-width="6"/><circle cx="50" cy="50" r="33" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="50" cy="50" r="5" fill="currentColor"/>' + Array.from({ length: 12 }, (_, i) => `<line x1="50" y1="50" x2="${50 + 33 * Math.cos((i * Math.PI) / 6)}" y2="${50 + 33 * Math.sin((i * Math.PI) / 6)}" stroke="currentColor" stroke-width="1.2"/>`).join(""),
    tires: '<circle cx="50" cy="50" r="40" fill="none" stroke="currentColor" stroke-width="10" stroke-dasharray="4 3"/><circle cx="50" cy="50" r="30" fill="none" stroke="currentColor" stroke-width="2"/>',
    tubes: '<circle cx="50" cy="50" r="34" fill="none" stroke="currentColor" stroke-width="7"/><rect x="47" y="8" width="6" height="14" rx="2" fill="currentColor"/>',
    saddle: '<path d="M10 52 C25 38 50 36 70 40 C82 42 92 46 92 52 C92 58 80 60 66 58 C50 56 38 64 26 64 C14 64 8 58 10 52Z" fill="currentColor" opacity=".85"/><line x1="40" y1="64" x2="60" y2="80" stroke="currentColor" stroke-width="3"/><line x1="56" y1="60" x2="62" y2="80" stroke="currentColor" stroke-width="3"/>',
    seatpost: '<rect x="44" y="20" width="12" height="70" rx="4" fill="currentColor" opacity=".85"/><rect x="34" y="12" width="32" height="10" rx="3" fill="currentColor"/>',
    pedals: '<rect x="22" y="34" width="56" height="32" rx="8" fill="none" stroke="currentColor" stroke-width="5"/><line x1="10" y1="50" x2="22" y2="50" stroke="currentColor" stroke-width="5"/>',
    groupset: '<circle cx="42" cy="50" r="30" fill="none" stroke="currentColor" stroke-width="5" stroke-dasharray="3 2"/><circle cx="42" cy="50" r="8" fill="currentColor"/><line x1="42" y1="50" x2="86" y2="74" stroke="currentColor" stroke-width="8" stroke-linecap="round"/>',
    accessories: '<line x1="15" y1="50" x2="80" y2="50" stroke="currentColor" stroke-width="4"/><path d="M80 38 L92 50 L80 62Z" fill="currentColor"/><circle cx="18" cy="50" r="7" fill="currentColor"/>',
  };
  // 図鑑にないパーツ(乗り換えプラン・NEWの部品)の写真。楽天市場のショップの商品写真を参照する
  // (出品が終わると写真が消えることがある。そのときは3Dのアイコンに戻る)
  const WEB_PHOTOS = [
    [/S-WORKS Aethos/i, "luggstore/cabinet/13555194/imgrc0185734735.jpg", "S-WORKS AETHOS フレームセット"],
    [/R9270/, "uemura-cycle-parts/cabinet/items/folder8/smn-0000009355y.jpg", "DURA-ACE Di2 R9270"],
    [/R8170/, "uemura-cycle-parts/cabinet/items/folder8/smn-0000009487y.jpg", "ULTEGRA Di2 R8170"],
    [/Obermayer/i, "luggstore/cabinet/12606308/imgrc0177011600.jpg", "Lightweight Obermayer"],
    [/一体型エアロハンドル/, "vision-stores/cabinet/13816686/36474963_4.jpg", "カーボン 一体型 エアロハンドル"],
    [/TCR ADVANCED SL DISC/i, "luggstore/cabinet/12578999/imgrc0176787883.jpg", "TCR ADVANCED SL DISC フレームセット"],
    [/SLR 1 42/i, "cycly/cabinet/0305/dw37n25_0.jpg", "GIANT SLR 1 ホイール"],
    [/CONTACT SLR ハンドル/i, "verygood-store/cabinet/cpo71/cpo-2608095102_1.jpg", "GIANT CONTACT SLR ハンドル"],
    [/FC-5700|105クランク/, "cycly/cabinet/0352/dw388r2_0.jpg", "FC-5700"],
    [/WH-9000-C24/, "cycly/cabinet/0367/dw385q7_0.jpg", "WH-9000 C24"],
  ];
  const webPhoto = (name) => {
    const m = WEB_PHOTOS.find(([re]) => re.test(name || ""));
    return m ? ["https://tshop.r10s.jp/" + m[1] + "?fitin=600:600", "https://search.rakuten.co.jp/search/mall/" + encodeURIComponent(m[2]) + "/", "ショップの写真"] : null;
  };
  // 写真がないときは、ガレージの3Dモデルから描き出したアイコン
  const part3d = (slot) => `<img class="g-pc-3d" src="assets/parts/${Parts.SLOTS.some((x) => x.id === slot) ? slot : "accessories"}.png" alt="" />`;
  function partPhoto(it) {
    const own = ownPhotos[it.id];
    const ai = AI.cachedImage(it.id);
    const svg = part3d(it.slot);
    if (own) return `<img src="${own}" alt="" />`;
    // メーカーの製品写真(読めなかったら絵に戻す)
    const url = it.img || (ai && ai.url);
    if (url) return `${svg}<img class="g-pc-web" src="${esc(url)}" alt="${esc(it.name)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()" />`;
    return svg;
  }
  function partCard(it) {
    const cur = G.builds.current.parts[it.slot];
    const curG = cur && cur.mounted !== false ? +cur.g || 0 : 0;
    const diff = it.kind === "delta" ? -(it.deltaG || 0) : it.g - curG;
    const inNext = Catalog.installed(G.builds.next, it);
    const inCur = Catalog.installed(G.builds.current, it);
    const find = AI.ready && !it.img && !ownPhotos[it.id] && !AI.cachedImage(it.id) ? `data-find-img="${it.id}"` : "";
    return `<article class="g-pc ${inCur ? "mine" : ""}">
      <div class="g-pc-img" data-prod="${it.id}" ${find}>${partPhoto(it)}
        <label class="g-pc-ph" title="写真を付ける">📷<input type="file" accept="image/*" data-prod-photo="${it.id}" hidden /></label>
        ${it.imgPage && !ownPhotos[it.id] ? `<a class="g-pc-src" href="${esc(it.imgPage)}" target="_blank" rel="noopener">${esc(it.imgLabel || "メーカーの写真")}</a>` : ""}</div>
      <div class="g-pc-body">
        <small class="g-pc-slot">${esc(Parts.slotName(it.slot))}${inCur ? " ・装着済み" : ""}</small>
        <strong class="g-pc-name">${esc(it.name)}</strong>
        <div class="g-pc-nums"><b>${it.kind === "delta" ? "" : it.g.toLocaleString() + "g"}</b>${diff ? `<em class="${diff < 0 ? "good" : "bad"}">${diff < 0 ? "−" : "+"}${Math.abs(diff).toLocaleString()}g</em>` : ""}</div>
        <div class="g-pc-price">${it.used ? `<span>中古 ${Catalog.yen(it.used[0])}〜${it.used[1].toLocaleString()}</span>` : `<span>新品のみ ${Catalog.yen(it.price)}</span>`}</div>
        ${it.spec ? `<dl class="g-pc-spec">${it.spec.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : ""}
        <div class="g-pc-btns">${inNext ? `<span class="g-tag">NEWに入っています</span>` : `<button class="btn sub" data-clerk-next="${it.id}">NEWに入れる</button>`}
          <a class="g-chip2" href="${esc(mercariUrl(it.name))}" target="_blank" rel="noopener">メルカリ</a>
          <a class="g-chip2" href="https://www.google.com/search?tbm=isch&q=${encodeURIComponent(it.name)}" target="_blank" rel="noopener">🔎 画像</a>
          ${inCur ? "" : `<button class="link" data-clerk-bought="${it.id}">買って付けた</button>`}
          <button class="g-pc-del" data-cat-del="${it.id}" title="図鑑から消す" aria-label="図鑑から消す">🗑</button></div>
      </div></article>`;
  }
  // ---------- ランクA・Sへの道 ----------
  // カタログのパーツを全部いちばん点が上がるものにした構成と、そのうえでランクA・Sに届く体重を出す
  // (加速・登坂・速さの点は「体重+バイク」で決まるので、ランクは体重で大きく動く)
  let rankPlan = null;
  function computeRankPlan() {
    const W0 = G.body.weight;
    const cache = new Map();
    const score = (b, w) => {
      const tire = (b.parts.tires && b.parts.tires.attrs && b.parts.tires.attrs.width) || 28;
      const aero = Parts.aeroOf(b.parts);
      const key = JSON.stringify([b.geo, b.pos, aero, tire, w]);
      let fit = cache.get(key);
      if (!fit) {
        fit = Fit.compute({ geo: b.geo, pos: b.pos, aero, wheelRadius: 0.311 + tire / 1000 }, Object.assign({}, G.body, { weight: w }), { coarse: true });
        cache.set(key, fit);
      }
      const bikeKg = bikeGrams(b) / 1000;
      const perf = Fit.performance(fit.cda.total, w + bikeKg, Parts.rotatingKg(b.parts));
      return Stats.compute(b, { fit, bikeKg, perf });
    };
    const hid = new Set(G.catalogHidden || []);
    const bySlot = {};
    for (const it of Catalog.ITEMS) if (!hid.has(it.id)) (bySlot[it.slot] = bySlot[it.slot] || []).push(it);
    const best = (key) => {
      const b = JSON.parse(JSON.stringify(G.builds[key]));
      const picks = [];
      for (let round = 0; round < 2; round++)
        for (const slot of Object.keys(bySlot)) {
          let top = score(b, W0).total, pick = null;
          for (const it of bySlot[slot]) {
            if (key !== "current" && slot === "wheels") continue; // 乗り換え車はディスク用のホイール(リムブレーキ用は付かない)
            if (it.kind === "delta" && (key !== "current" || Catalog.installed(b, it))) continue;
            const t = JSON.parse(JSON.stringify(b));
            Catalog.apply(t, it);
            const sc = score(t, W0).total;
            if (sc > top) (top = sc), (pick = it);
          }
          if (pick) {
            Catalog.apply(b, pick);
            // 同じ部位をもっと良いものに替え直したら、前の候補は一覧から外す
            if (pick.kind === "swap") for (let i = picks.length - 1; i >= 0; i--) if (picks[i].slot === pick.slot && picks[i].kind === "swap") picks.splice(i, 1);
            picks.push(pick);
          }
        }
      return { b, picks };
    };
    const minW = Math.round(20 * G.body.height * G.body.height); // これより軽くは勧めない(BMI 20)
    const need = (b, target) => {
      for (let w = Math.floor(W0); w >= minW; w--) if (score(b, w).total >= target) return w;
      return null;
    };
    const rows = ["current", ...altKeys()].map((key) => {
      const pl = ALT_PLANS.find((x) => x.key === key);
      const { b, picks } = pl && pl.fixed ? { b: G.builds[key], picks: [] } : best(key);
      const now = score(b, W0);
      return { key, b, picks, now: now.total, rank: now.rank, kg: bikeGrams(b) / 1000, a: need(b, 680), s: need(b, 800), floor: score(b, minW).total };
    });
    return { rows, minW, base: score(G.builds.current, W0), at: W0 };
  }
  function rankHtml() {
    const p = rankPlan;
    const label = (k) => {
      const pl = ALT_PLANS.find((x) => x.key === k);
      return k === "current" ? "R3延命(いまのバイク+パーツ)" : pl.fixed ? pl.title : pl.short + " に乗り換え+パーツ";
    };
    const wtxt = (w, r) => (w == null ? `<span class="muted">届かない<small>${p.minW}kgでも${r.floor}点</small></span>` : w >= Math.floor(p.at) ? `<b class="good">いまの体重で届く</b>` : `<b>${w}kg</b><small>あと−${(p.at - w).toFixed(0)}kg</small>`);
    return `<details class="card g-fold-card g-tools g-rank" data-fold="rank" ${openFolds.has("rank") ? "open" : ""}><summary>🏅 ランクA・Sの構成<small>いちばん点が上がるパーツの組み合わせと、必要な体重</small></summary>
      ${
        p
          ? `<p class="small">いまは <b>${p.base.total}点・ランク${p.base.rank}</b>(体重${p.at}kg)。Aは680点、Sは800点から。加速・登坂・速さの点は「体重+バイク」で決まるので、<b>ランクはパーツよりも体重で大きく動きます。</b></p>
        <table class="g-table g-ranktab"><tr><th>構成</th><th>いまの体重</th><th>ランクA</th><th>ランクS</th></tr>
          ${p.rows.map((r) => `<tr><td>${esc(label(r.key))}<small>${r.kg.toFixed(2)}kg</small></td><td><b>${r.now}点</b><small>ランク${r.rank}</small></td><td>${wtxt(r.a, r)}</td><td>${wtxt(r.s, r)}</td></tr>`).join("")}
        </table>
        ${p.rows.map((r) => `<div class="g-rank-set"><p class="g-sub">${esc(label(r.key))}のパーツ</p>
          ${(ALT_PLANS.find((x) => x.key === r.key) || {}).fixed ? `<p class="muted small">3Dの左上で「${esc(ALT_PLANS.find((x) => x.key === r.key).chip)}」を選ぶと、パーツの一覧を見られます。</p>` : r.picks.length ? `<ul>${r.picks.map((it) => `<li>${esc(Parts.slotName(it.slot))}: <b>${esc(it.name)}</b></li>`).join("")}</ul>` : `<p class="muted small">替えて点が上がるパーツはありません。</p>`}
          ${r.key === "current" && r.picks.length ? `<button class="btn sub" data-rank-apply="current">この構成をNEWに入れる</button>` : ""}</div>`).join("")}
        <p class="muted small">図鑑に載っているパーツの中での組み合わせです(図鑑から消したパーツは使いません)。体重は ${p.minW}kg(BMI 20)より下は出していません。ポジションは今のままで計算しています。</p>
        <button class="link" data-rank="calc">計算し直す</button>`
          : `<p class="small">図鑑のパーツを全部試して、いちばん総合点が上がる組み合わせを探します。そのうえで、ランクA(680点)とランクS(800点)に届く体重も出します。</p>
        <button class="btn sub" data-rank="calc">計算する(数秒かかります)</button>`
      }
    </details>`;
  }

  // カスタムおすすめ TOP5(図鑑の見出し。図鑑と同じカード)
  function topPicksHtml(hidden) {
    let ranks = [];
    try {
      ranks = pickRank(5);
    } catch (e) {
      console.error(e);
    }
    const RKN = ["① 次にカスタム", "② その次", "③ その次の次", "④", "⑤"];
    const cards = ranks
      .map((c, i) => {
        let tag = `<i class="g-pc-rank r${i + 1}">${RKN[i]}</i>`;
        const src = c.item ? null : G.builds[c.plan || "next"];
        const ids = c.ids || [c.slot];
        const p = src && src.parts[c.slot];
        const it = c.item || (p && p.shop && p.shop.id && Catalog.byId(p.shop.id));
        if (it && hidden.has(it.id)) return "";
        // ディスクのバイクに持っていけるか(アセンブル表と同じ印)
        const planDisc = c.plan && /ディスク|DISC/i.test(((G.builds[c.plan].parts.groupset || {}).name || "") + ((G.builds[c.plan].parts.frame || {}).name || ""));
        let [dc, why] = diskCarry(c.slot, it ? it.name : p && p.name);
        if (planDisc && dc !== "ok") (dc = "ok"), (why = "ディスクのバイク(S-WORKS Aethos 構成)用のパーツ");
        tag += `<i class="mx-dc g-pc-dc ${dc}" title="${esc(why)}">${{ ok: "ディスク◎", cond: "ディスク△", no: "ディスク×" }[dc]}</i>`;
        const whyHtml = `<p class="g-pc-dcwhy small"><i class="mx-dc ${dc}">${{ ok: "ディスク◎", cond: "ディスク△", no: "ディスク×" }[dc]}</i> ${esc(why)}</p>`;
        if (it && ids.length === 1) return partCard(it).replace('loading="lazy"', 'loading="eager"').replace('<article class="g-pc', `<article class="g-pc g-pc-top r${i + 1}`).replace('<div class="g-pc-img"', `${tag}<div class="g-pc-img"`).replace('<div class="g-pc-btns">', `${whyHtml}<div class="g-pc-btns">`);
        // 図鑑にないパーツ(S狙いの構成のフレームセットなど)
        const parts = ids.map((k) => src.parts[k]).filter((x) => x && x.mounted !== false);
        const name = parts.filter((x, j) => !j || (+x.g > 0 && !/含む/.test(x.name))).map((x) => x.name).join(" + ");
        const g = parts.reduce((a, x) => a + (+x.g || 0), 0);
        const dg = -Math.round((c.w || 0) * 1000);
        const head = c.slot === "frame" ? "フレームセット" : c.slot === "handlebar" ? "ハンドル+ステム" : c.slot === "tires" ? "タイヤ+チューブ" : Parts.slotName(c.slot);
        const pl = c.plan && ALT_PLANS.find((x) => x.key === c.plan);
        const year = c.slot === "frame" && pl && pl.frameYear ? `<dl class="g-pc-spec"><dt>狙う年代</dt><dd>${esc(pl.frameYear)}</dd></dl>` : "";
        return `<article class="g-pc g-pc-top r${i + 1}">${tag}
          <div class="g-pc-img">${part3d(c.slot === "groupset" ? "groupset" : c.slot)}${(() => {
            const ph = webPhoto(name);
            return ph ? `<img class="g-pc-web" src="${esc(ph[0])}" alt="${esc(name)}" referrerpolicy="no-referrer" onerror="this.remove()" /><a class="g-pc-src" href="${esc(ph[1])}" target="_blank" rel="noopener">${esc(ph[2])}</a>` : "";
          })()}</div>
          <div class="g-pc-body">
            <small class="g-pc-slot">${esc(head)}${c.plan ? "・S-WORKS Aethos 構成から" : ""}</small>
            <strong class="g-pc-name">${esc(name)}</strong>
            <div class="g-pc-nums"><b>${g.toLocaleString()}g</b>${dg ? `<em class="${dg < 0 ? "good" : "bad"}">${dg < 0 ? "−" : "+"}${Math.abs(dg).toLocaleString()}g</em>` : ""}</div>
            <div class="g-pc-price">${c.yen ? `<span>中古 ${Catalog.yen(c.yen)}</span>` : ""}</div>
            ${year}
            ${whyHtml}
            <div class="g-pc-btns"><a class="g-chip2" href="${esc(mercariUrl(parts[0] ? parts[0].name : name))}" target="_blank" rel="noopener">メルカリ</a>
              <a class="g-chip2" href="https://www.google.com/search?tbm=isch&q=${encodeURIComponent(parts[0] ? parts[0].name : name)}" target="_blank" rel="noopener">🔎 画像</a></div>
          </div></article>`;
      })
      .filter(Boolean);
    if (!cards.length) return "";
    return `<div class="g-pc-sec g-pc-topsec"><p class="g-pc-tophead"><b>🔥 カスタムおすすめ TOP${cards.length}</b><small>この順番で替えると速さ・軽さがいちばん上がる</small></p>
      <div class="g-pc-grid">${cards.join("")}</div></div>`;
  }
  function pcatHtml() {
    const hidden = new Set(G.catalogHidden || []); // 図鑑から消したパーツ(戻せる)
    return `
      <section class="card g-pcat">
        <h2>🛒 パーツ図鑑</h2>
        <p class="muted small">重さの差は「装着済み」と比べた値。重さ・価格は目安です。</p>
        ${topPicksHtml(hidden)}
        ${CAT_TABS.map(([k, l]) => {
          const items = Catalog.ITEMS.filter((it) => it.slot === k && !hidden.has(it.id));
          if (!items.length) return "";
          const best = Math.min(...items.map((it) => (it.kind === "delta" ? -(it.deltaG || 0) : it.g - ((G.builds.current.parts[k] || {}).g || 0))));
          return `<details class="g-pc-sec" data-cat-sec="${k}" ${catOpen.has(k) ? "open" : ""}><summary><b>${l}</b><small>${items.length}点${best < 0 ? `・最大 −${Math.abs(best)}g` : ""}</small></summary>
            <div class="g-pc-grid">${items.map(partCard).join("")}</div></details>`;
        }).join("")}
        ${"" /* 消したパーツは出さない */}
      </section>`;
  }
  // 自分で整備するための工具(持っているものはチェック)
  const DIY_TOOLS = [
    ["pump", "空気圧計つきのフロアポンプ(仏式)", 4000],
    ["hex", "六角レンチのセット(2〜8mm)", 2000],
    ["torque", "トルクレンチ(2〜15N·m)", 6000],
    ["lever", "タイヤレバー・パンク修理キット", 1000],
    ["checker", "チェーンチェッカー", 1000],
    ["cutter", "チェーンカッター+10速ミッシングリンク", 3000],
    ["wirecut", "ワイヤーカッター", 2500],
    ["stand", "作業スタンド", 6000],
    ["clean", "チェーンオイル・ディグリーザー・ウエス", 2000],
    ["sprocket", "スプロケット外し+チェーンウィップ", 3000],
  ];
  // 工具セット(まとめて買ったもの)。covers: このセットでまかなえる工具。
  // 何も選んでいないとき(初めて)は own:true のセットを持っている扱いにする。
  const TOOL_SETS = [
    { id: "cyclists23", name: "CYCLISTS 自転車専用工具セット 23点", yen: 12980, own: true, covers: ["hex", "lever", "checker", "cutter", "sprocket"],
      note: "六角レンチ・タイヤレバー・チェーンチェッカー・チェーンカッター・スプロケット外し+チェーンウィップ・クランク/BB/ペダル用の工具が入っています。10速のミッシングリンクは別売り。空気入れ・トルクレンチ・ワイヤーカッター・スタンド・オイルは入っていません(中身は一般的な23点セットの構成で、実物と違っていたら直します)" },
  ];
  const ownedSets = (c) => TOOL_SETS.filter((s) => (c.toolSets ? c.toolSets.includes(s.id) : s.own));
  const setCovered = (c) => new Set(ownedSets(c).flatMap((s) => s.covers));
  // 持っている工具(セットの分 + 1つずつチェックした分)
  const ownedTools = (c) => {
    // 「持っている」と聞いた工具を、最初の1回だけチェックしておく(あとから外せる)
    const done = new Set(c.seedTools || (c.seedPump ? ["pump"] : []));
    const add = ["pump", "torque"].filter((id) => !done.has(id));
    if (add.length) (c.tools = [...new Set([...(c.tools || []), ...add])]), (c.seedTools = [...done, ...add]);
    return new Set([...(c.tools || []), ...setCovered(c)]);
  };
  // お店で整備したときの記録(言われたこと)。st: fixed=直してもらった / watch=様子見
  const SERVICE_LOG = [
    {
      date: "2026-11-21", shop: "トキノさん", yen: 40000,
      items: [
        ["watch", "ディレイラーハンガーが少し曲がっている", "交換すると工賃・パーツ代が上がるので今のまま。月1回、変速機とスポークのすき間を見る"],
        ["fixed", "変速ワイヤーの通し方(後ろの変速機の手前)", "フレームの内側を通っていた → 外側が正解"],
        ["fixed", "スプロケットのスペーサー", "抜け・入れ違いがあり、ちゃんとはまっていなくて、チェーンに引かれて斜めになっていた"],
        ["fixed", "Vブレーキのバネ", "バネの端がフレームの穴にはまっておらず、ガバガバになっていた"],
        ["fixed", "STIが戻らない", "STIのところのアウターキャップがなく、変速が戻らなくなっていた"],
      ],
      lessons: ["外す前に写真を撮る(ワイヤーの通り道・部品の順番)", "スプロケットは順番どおり、ロックリングは約40N·m。11速ホイールには1.85mmスペーサー", "アウターの両端に必ずキャップ", "ブレーキは作業後、左右のアームの戻りを確認", "いちばん軽いギアで変速機とスポークのすき間を見る"],
    },
  ];
  function serviceLogHtml() {
    return `<details class="g-svc" data-fold="svclog" ${openFolds.has("svclog") ? "open" : ""}><summary>📋 整備の記録(お店で言われたこと)<small>${SERVICE_LOG.length}回</small></summary>
      ${SERVICE_LOG.map((r) => `<div class="g-svc-rec"><p class="g-svc-head"><b>${esc(r.date)}</b> ${esc(r.shop)}<span>整備費用 ${Catalog.yen(r.yen)}</span></p>
        <ul class="g-svc-items">${r.items.map(([st, t, d]) => `<li class="${st}"><em>${st === "watch" ? "様子見" : "直した"}</em><div><b>${esc(t)}</b><small>${esc(d)}</small></div></li>`).join("")}</ul>
        <p class="small g-svc-l"><b>自分で整備するときの教訓</b></p><ol class="small g-svc-l">${r.lessons.map((l) => `<li>${esc(l)}</li>`).join("")}</ol></div>`).join("")}
    </details>`;
  }
  // 買いどきメモ(お店のセールの予定)
  function salesHtml() {
    const ss = Clerk.sales().filter((s) => s.st !== "past");
    if (!ss.length) return "";
    const md = (d) => d.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, "$1年$2月");
    return ss.map((s) => `<div class="g-sale ${s.st}"><span class="g-sale-ic">🏷</span><div><b>${md(s.from)} ${esc(s.shop)} ${esc(s.label)}</b>
        <small>${esc(s.what)}が <strong>${s.off}%オフ</strong>。${esc(s.note)}</small></div>
        <em>${s.st === "now" ? "開催中" : `あと約${s.days}日`}</em></div>`).join("");
  }
  const LV = ["", "かんたん", "ふつう", "むずかしい"];
  function diyHtml(c) {
    const owned = ownedTools(c), inSet = setCovered(c), sets = ownedSets(c);
    const log = c.diyLog || [];
    const saved = log.reduce((a, x) => a + (x.yen || 0), 0);
    // セットで持っている工具はセットの値段で数える
    const toolCost = sets.reduce((a, x) => a + x.yen, 0) + DIY_TOOLS.filter(([id]) => owned.has(id) && !inSet.has(id)).reduce((a, t) => a + t[2], 0);
    const allCost = sets.reduce((a, x) => a + x.yen, 0) + DIY_TOOLS.filter(([id]) => !inSet.has(id)).reduce((a, t) => a + t[2], 0);
    const pct = toolCost ? Math.min(100, Math.round((saved / toolCost) * 100)) : 0;
    return `<div class="g-diy">
        <div class="g-diy-kpis">
          <div><small>自分でやって浮いた工賃</small><b>${Catalog.yen(saved)}</b><span>${log.length}回</span></div>
          <div><small>工具代(持っている分)</small><b>${Catalog.yen(toolCost)}</b><span>全部そろえると ${Catalog.yen(allCost)}</span></div>
          <div class="${toolCost && saved >= toolCost ? "ok" : ""}"><small>工具代の回収</small><b>${toolCost ? (saved >= toolCost ? "回収済み 🎉" : pct + "%") : "—"}</b><span>${toolCost && saved < toolCost ? `あと ${Catalog.yen(toolCost - saved)}` : toolCost ? `+${Catalog.yen(saved - toolCost)} の得` : "工具にチェックを入れると出ます"}</span></div>
        </div>
        ${toolCost ? `<div class="g-diy-bar"><i style="width:${pct}%"></i></div>` : ""}
        <details class="g-diy-tools" data-fold="diytools" ${openFolds.has("diytools") ? "open" : ""}><summary>🧰 工具(持っているものにチェック) ${owned.size}/${DIY_TOOLS.length}</summary>
          <div class="g-diy-tl">${TOOL_SETS.map((x) => { const on = sets.includes(x); return `<button type="button" class="g-diy-tool set ${on ? "on" : ""}" data-diy-set="${x.id}"><i>${on ? "✓" : ""}</i><span>🧰 ${esc(x.name)}</span><small>${Catalog.yen(x.yen)}</small></button>`; }).join("")}</div>
          ${sets.map((x) => `<p class="muted small">${esc(x.name)}: ${esc(x.note)}</p>`).join("")}
          <div class="g-diy-tl">${DIY_TOOLS.map(([id, name, yen]) => `<button type="button" class="g-diy-tool ${owned.has(id) ? "on" : ""} ${inSet.has(id) ? "inset" : ""}" data-diy-tool="${id}" ${inSet.has(id) ? "disabled" : ""}><i>${owned.has(id) ? "✓" : ""}</i><span>${esc(name)}</span><small>${inSet.has(id) ? "セットに入っている" : Catalog.yen(yen)}</small></button>`).join("")}</div>
          <p class="muted small">お店に任せるもの: ホイールの振れ取り・ヘッドパーツ・(ディスクにしたら)油圧ブレーキのエア抜き。初めての作業は、終わったあとに一度お店で見てもらうと安心です。</p>
        </details>
      </div>`;
  }
  function foldHtml() {
    const c = clerkState();
    const ms = Clerk.maintenance(Store.rides, c.maint);
    const owned = ownedTools(c);
    const toolName = (id) => (DIY_TOOLS.find((t) => t[0] === id) || [, id])[1];
    // かんたんな整備はたたんでおく。ハンガーの曲がりは様子見なので出しておく
    const hard = (m) => (m.lv || 1) >= 2 || m.id === "hanger";
    const maintHtml = `
      <section class="card g-maint">
        <h2>🔧 メカニックの整備メモ <span class="g-total">${Math.round(Clerk.totalKm(Store.rides)).toLocaleString()}km</span></h2>
        ${salesHtml()}
        ${diyHtml(c)}
        ${serviceLogHtml()}
        ${ms
          .filter(hard)
          .map(rowHtml)
          .join("")}
        <details class="g-maint-easy" data-fold="easy" ${openFolds.has("easy") ? "open" : ""}><summary>かんたんな整備(自分でできるもの) ${ms.filter((m) => !hard(m)).length}件</summary>${ms.filter((m) => !hard(m)).map(rowHtml).join("")}</details>
        <p class="muted small">距離は、このアプリで記録したライドの合計です。工賃はお店によって違う目安です。</p>
      </section>`;
    return `<details class="card g-fold-card g-tools" id="g-fold" ${foldOpen ? "open" : ""}><summary>🔧 整備メモ・近くのお店<small>ふつう以上の整備の時期、荻窪まわりのショップ</small></summary>${maintHtml}${shopsHtml()}</details>`;
    function rowHtml(m) {
            const miss = (m.tools || []).filter((t) => !owned.has(t));
            return `<div class="g-maint-row ${m.due ? "due" : ""}"><div><strong>${m.label}</strong>
              <span class="g-diy-tags"><em class="lv${m.lv || 1}">自分で: ${LV[m.lv || 1]}</em>${m.fee ? `<em>お店の工賃 約${Catalog.yen(m.fee)}</em>` : ""}${miss.length ? `<em class="miss" title="${esc(miss.map(toolName).join("、"))}">工具が足りない ${miss.length}</em>` : (m.tools || []).length ? `<em class="have">工具そろってる</em>` : ""}</span>
              <small>${m.never ? "まだ記録がありません" : m.km ? `前回から ${Math.round(m.sinceKm)}km / 目安 ${m.km.toLocaleString()}km` : `前回から ${Math.floor(m.sinceDays)}日 / 目安 ${m.days}日`}</small>
              <details class="g-diy-how" data-fold="how-${m.id}" ${openFolds.has("how-" + m.id) ? "open" : ""}><summary>やり方</summary><p class="small">${esc(m.how)}</p>${(m.tools || []).length ? `<p class="small muted">工具: ${m.tools.map((t) => `${owned.has(t) ? "✓" : "・"}${esc(toolName(t))}`).join(" ")}</p>` : ""}
                <p class="small"><a href="https://www.youtube.com/results?search_query=${encodeURIComponent(m.q || m.label)}" target="_blank" rel="noopener">▶ 動画で見る</a>　<a href="https://si.shimano.com/ja/" target="_blank" rel="noopener">📘 シマノの説明書</a></p></details></div>
              <div class="g-maint-btns"><button class="btn sub" data-maint-self="${m.id}">自分でやった</button>${m.fee ? `<button class="link" data-maint="${m.id}">お店でやった</button>` : ""}</div></div>`;
    }
  }

  // ---------- 近くのメンテナンス店 ----------
  let shopForm = null;
  function shopsHtml() {
    const list = G.shops || [];
    const tel = (t) => String(t || "").replace(/[^\d+]/g, "");
    return `<section class="card g-shops">
        <h2>🏪 近くのメンテナンス店</h2>
        <p class="small">荻窪のまわりで、ロードバイクの整備を頼めるお店です。口コミはどこも数件と少ないので、作業の内容と工賃は電話で確かめてから持ち込みましょう。</p>
        <p class="muted small">使い分けの目安: ドロップ化などの改造 → ${esc((Shops.forJob(list, "custom")[0] || {}).name || "—")} ／ GIANTの相談 → ${esc((Shops.forJob(list, "giant")[0] || {}).name || "—")} ／ オーバーホール → ${esc((Shops.forJob(list, "overhaul")[0] || {}).name || "—")} ／ 急ぎのパンク → ${esc((Shops.forJob(list, "quick").slice(-1)[0] || {}).name || "—")}</p>
        ${list
          .map(
            (x) => `<div class="g-shop">
              <div class="g-shop-head"><strong>${esc(x.name)}</strong>${(x.tags || []).map((t) => `<em>${esc(t)}</em>`).join("")}</div>
              <small class="g-shop-addr">📍 ${esc(x.addr || "")}${x.hours ? `<br />🕘 ${esc(x.hours)}` : ""}</small>
              ${x.good ? `<p class="small">👍 ${esc(x.good)}</p>` : ""}
              ${x.note ? `<p class="small muted">📝 ${esc(x.note)}</p>` : ""}
              <label class="g-field"><span>自分のメモ</span><input type="text" data-shop-memo="${x.id}" value="${esc(x.memo || "")}" placeholder="例: 10/25 チェーン交換 ¥3,500" /></label>
              <div class="g-plan-btns">
                ${x.tel ? `<a class="btn sub" href="tel:${tel(x.tel)}">📞 ${esc(x.tel)}</a>` : ""}
                <a class="btn sub" href="${Shops.routeUrl(x)}" target="_blank" rel="noopener">🚲 行き方</a>
                <a class="link" href="${Shops.mapUrl(x)}" target="_blank" rel="noopener">地図</a>
                ${x.src ? `<a class="link" href="${esc(x.src)}" target="_blank" rel="noopener">情報元</a>` : ""}
                <button class="link danger" data-shop-del="${x.id}">消す</button>
              </div></div>`
          )
          .join("")}
        ${
          shopForm
            ? `<div class="g-shop g-shop-form">
                <label class="g-field"><span>店名</span><input type="text" id="shop-name" value="${esc(shopForm.name)}" /></label>
                <label class="g-field"><span>住所</span><input type="text" id="shop-addr" value="${esc(shopForm.addr)}" /></label>
                <label class="g-field"><span>電話</span><input type="tel" id="shop-tel" value="${esc(shopForm.tel)}" /></label>
                <label class="g-field"><span>メモ</span><input type="text" id="shop-note" value="${esc(shopForm.note)}" /></label>
                <div class="g-plan-btns"><button class="btn sub" data-shop="save">追加する</button><button class="link" data-shop="cancel">やめる</button></div>
              </div>`
            : `<div class="g-plan-btns"><button class="btn sub" data-shop="new">＋ お店を追加</button>${list.length < Shops.DEFAULTS.length ? `<button class="link" data-shop="restore">消したおすすめを戻す</button>` : ""}</div>`
        }
        <p class="muted small">2026年10月にネットの店舗情報と口コミから調べました。営業時間・定休日は変わることがあります。</p>
      </section>`;
  }

  // ---------- コスパ順のアップグレード計画(1円あたりの軽量化・Sランクまでの値段) ----------
  function ladderOf() {
    const h = clerkState().hearing;
    const usedOk = !h || h.usedOk !== false;
    const scoreOf = (b) => {
      const st = statsOf(b);
      return { total: st.total, rank: st.rank, kg: bikeGrams(b) / 1000 };
    };
    return Object.assign(Clerk.ladder(G.builds.current, usedOk, scoreOf), { usedOk });
  }

  function ladderHtml() {
    const L = ladderOf();
    const rk = (r) => `<b class="ac-rank r-${r}">${r}</b>`;
    const head =
      L.start.rank === "S"
        ? `<p class="g-plan-sum">いまのバイクで、もう <strong>Sランク</strong>(${L.start.total}点)です!</p>`
        : L.sCost != null
          ? `<p class="g-plan-sum">Sランクまで <strong>${Catalog.yen(L.sCost)}</strong>(${L.sAt + 1}点替える)</p>`
          : `<p class="g-plan-sum">カタログのパーツだけでは、Sランク(800点)に届きません。ぜんぶ替えて ${rk(L.top.rank)} ${L.top.total}点(あと${800 - L.top.total}点)</p>
             <p class="muted small">残りは、フィッティング(姿勢を低く・空気抵抗を小さく)か、体重を落とすと上がります。</p>`;
    const rows = L.steps
      .map(
        (x, i) => `<div class="g-ladder-row ${i === L.sAt ? "goal" : ""}">
          <div class="g-plan-n">${i + 1}</div>
          <div class="g-plan-body">
            <small>${esc(Parts.slotName(x.item.slot))}${x.phase === "score" ? "・点を上げる" : ""}</small><strong>${esc(x.item.name)}</strong>
            <div class="g-plan-meta"><b>${x.save > 0 ? `−${x.save}g` : `+${x.gain}点`}・${Catalog.yen(x.cost)}${x.save > 0 ? `・<em>${x.gpk.toFixed(1)}g/千円</em>` : ""}</b>
              <span>累計 ${Catalog.yen(x.cum)} → ${x.after.kg.toFixed(2)}kg・${x.after.total}点 ${rk(x.after.rank)}${x.rankUp ? `<em class="g-rankup">RANK UP</em>` : ""}</span></div>
            <button class="link" data-ladder="${i}">ここまでNEWに組む</button>
          </div></div>`
      )
      .join("");
    return `<section class="card g-plan g-ladder">
        <h2>💴 コスパ順アップグレード</h2>
        <p class="small">いまのバイク(${L.start.kg.toFixed(2)}kg・${L.start.total}点 ${rk(L.start.rank)})から、1円あたりで軽くなる順に並べました(${L.usedOk ? "中古の相場" : "新品の値段"}で計算)。</p>
        ${head}
        ${rows || `<p class="muted">これ以上、カタログで効くパーツはありません。</p>`}
      </section>`;
  }

  // ---------- 🎬 動画を作る ----------
  const MOVIE_LABEL = { wheels: "WHEELS", frame: "FRAME", saddle: "SADDLE", handlebar: "COCKPIT", groupset: "DRIVETRAIN", tires: "TIRES", pedals: "PEDALS", seatpost: "SEATPOST" };
  async function movieData() {
    const b = B();
    const st = statsOf(b);
    const frame = b.parts.frame || {};
    const title = frame.libId || !/^(カーボン|アルミ|クロモリ)/.test(frame.name || "") ? frame.name || b.name : b.name;
    const order = ["wheels", "frame", "saddle", "handlebar", "groupset", "tires", "pedals", "seatpost"];
    const withPhoto = order.filter((s) => b.parts[s] && b.parts[s].mounted !== false && b.parts[s].libId && (libItem(b.parts[s].libId) || {}).photoId);
    const slots = withPhoto.concat(order.filter((s) => !withPhoto.includes(s) && b.parts[s] && b.parts[s].mounted !== false)).slice(0, 3);
    const parts = [];
    for (const s of slots) {
      const p = b.parts[s];
      const it = p.libId ? libItem(p.libId) : null;
      let img = null;
      if (it && it.photoId) {
        try {
          const blob = await Library.getPhoto(it.photoId);
          if (blob) img = await createImageBitmap(blob);
        } catch (e) {}
      }
      parts.push({ slot: s, label: MOVIE_LABEL[s] || s.toUpperCase(), name: p.name, g: +p.g || 0, img });
    }
    const d = new Date();
    return {
      title,
      sub: `${G.active === "current" ? "いまのバイク" : "NEWの構成"} ・ ${(bikeGrams(b) / 1000).toFixed(2)}kg ・ ${st.rank}ランク`,
      kg: bikeGrams(b) / 1000,
      rank: st.rank,
      total: st.total,
      rows: Stats.ROWS.map((r) => ({ en: r.en, ja: r.ja, bar: Math.round(st.v[r.k].bar) })),
      parts,
      date: `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`,
    };
  }

  let movieUrl = null;
  function openMovie() {
    closeMovie();
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div class="mv" id="mv"><div class="mv-panel">
        <div class="mv-head"><strong>🎬 動画を作る</strong><button class="mv-x" data-mv="close" aria-label="閉じる">×</button></div>
        <div class="mv-body" id="mv-body">
          <p>いまの${G.active === "current" ? "装着済み" : "NEW"}のバイクで、映画の予告のような縦長の動画(約16秒・音つき)を作ります。</p>
          <ul class="mv-list"><li>3Dのバイクをカメラが回り込んで撮影</li><li>パーツの写真は、ゆっくり動く写真に</li><li>重さ・性能・ランクを、文字とグラフの動きで</li></ul>
          <p class="muted small">撮影の間(約16秒)はこの画面のままにしてください。音が出ます。作った動画はこの端末の中だけにあります。</p>
          <button class="btn start" data-mv="start">撮影スタート</button>
        </div></div></div>`
    );
  }
  function closeMovie() {
    const el = document.getElementById("mv");
    if (el) el.remove();
    if (movieUrl) URL.revokeObjectURL(movieUrl), (movieUrl = null);
  }
  async function startMovie() {
    const body = document.getElementById("mv-body");
    if (!body) return;
    body.innerHTML = `<canvas class="mv-prev" id="mv-prev" width="270" height="480"></canvas><div class="mv-bar"><i id="mv-bar"></i></div><p class="muted small" id="mv-msg">撮影中…</p>`;
    const prev = document.getElementById("mv-prev").getContext("2d");
    try {
      const data = await movieData();
      const out = await Movie.make(data, (k, cv) => {
        prev.drawImage(cv, 0, 0, 270, 480);
        const bar = document.getElementById("mv-bar");
        if (bar) bar.style.width = `${Math.round(k * 100)}%`;
      });
      const b2 = document.getElementById("mv-body");
      if (!b2) return;
      movieUrl = URL.createObjectURL(out.blob);
      b2.innerHTML = `<video class="mv-video" src="${movieUrl}" controls playsinline autoplay loop></video>
        <div class="g-plan-btns"><button class="btn start" data-mv="share" data-ext="${out.ext}">📤 保存・共有</button><button class="btn sub" data-mv="again">もう一度撮る</button></div>
        <p class="muted small">${out.ext === "webm" ? "WebM形式で書き出しました。TikTokなどに上げるときは、いったん写真アプリなどで保存してから選んでください。" : "MP4形式で書き出しました。"}</p>`;
      b2.querySelector("video").dataset.blob = "1";
      movieBlob = out;
    } catch (e) {
      const b2 = document.getElementById("mv-body");
      if (b2) b2.innerHTML = `<p class="notice warn">動画を作れませんでした: ${esc(e.message || String(e))}</p><button class="btn sub" data-mv="again">もう一度</button>`;
    }
  }
  let movieBlob = null;
  async function shareMovie() {
    if (!movieBlob) return;
    const name = `my-bike-${Date.now()}.${movieBlob.ext}`;
    const file = new File([movieBlob.blob], name, { type: movieBlob.type });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) return void (await navigator.share({ files: [file], title: "MY MACHINE" }));
    } catch (e) {
      if (e && e.name === "AbortError") return;
    }
    const a = document.createElement("a");
    a.href = movieUrl;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-mv]");
    if (!b) return;
    const a = b.dataset.mv;
    if (a === "close") closeMovie();
    if (a === "start") startMovie();
    if (a === "again") openMovie();
    if (a === "share") shareMovie();
  });

  // 3Dの上に出す吹き出し(今日のひとこと)
  function renderBubble() {
    if (!has3D) return;
    let el2 = document.getElementById("bubble");
    const today = new Date().toDateString();
    const c = clerkState();
    if (mode === "ride" || c.bubbleHidden === today) {
      if (el2) el2.remove();
      return;
    }
    const text = Clerk.comments(clerkContext())[0];
    if (!el2) {
      stage.insertAdjacentHTML("beforeend", `<div class="g-bubble" id="bubble"></div>`);
      el2 = document.getElementById("bubble");
    }
    el2.innerHTML = `<button class="g-bubble-main" data-tab="clerk"><span class="g-bubble-face">🧑‍🔧</span><span class="g-bubble-text">${esc(text)}</span></button><button class="g-bubble-x" id="bubble-x" aria-label="今日は閉じる">×</button>`;
  }

  // 整備士(吹き出し)を押したら、パーツ画面の下の「整備メモ・近くのお店」を開いて見せる
  let foldOpen = false;
  function openClerk() {
    tab = "parts";
    foldOpen = true;
    if (mode !== "mechanic") setMode("mechanic");
    renderTabs();
    renderTools();
    renderPanel();
    renderBubble();
    const f = document.getElementById("g-fold");
    if (f) f.scrollIntoView({ behavior: "smooth", block: "start" });
    if (has3D) View3D.waveClerk();
    window.scrollTo({ top: document.getElementById("tabs").offsetTop - 60, behavior: "smooth" });
  }

  function readHearing() {
    const c = clerkState();
    const goals = [...document.querySelectorAll("[data-hear-goal]")].filter((x) => x.checked).map((x) => x.dataset.hearGoal);
    const budget = Math.max(1000, +document.getElementById("hear-budget").value || 30000);
    const usedOk = document.getElementById("hear-used").checked;
    c.hearing = { budget, goals: goals.length ? goals : ["light"], usedOk, choices: (c.hearing && c.hearing.choices) || undefined };
  }

  function renderPanel() {
    const panel = document.getElementById("panel");
    panel.innerHTML = (tab === "mon" ? "" : trendHtml()) + (tab === "fit" ? fitPanel() : tab === "mon" ? monstersHtml() : partsPanel());
    if (tab === "aero") drawSilhouette();
    if (tab === "parts") loadPhotos();
    renderPartCard();
    fillProdImgs();
    if (typeof Decide !== "undefined") Decide.mount(panel, decideCtx(), renderPanel);
    if (typeof Sync !== "undefined" && tab === "parts") {
      panel.insertAdjacentHTML("beforeend", Sync.panelHtml());
      Sync.bindPanel(panel, renderPanel);
    }
  }

  // data-path("pos.stemLength" など)に値を書き込む
  function setPath(path, raw, scale) {
    const keys = path.split(".");
    let obj = keys[0] === "body" ? G.body : keys[0] === "goal" ? G : B();
    if (keys[0] === "body") keys.shift();
    if (path === "goal") {
      G.goal = raw;
      return;
    }
    for (let i = 0; i < keys.length - 1; i++) {
      if (obj[keys[i]] == null) obj[keys[i]] = {};
      obj = obj[keys[i]];
    }
    const last = keys[keys.length - 1];
    let val = raw;
    if (last === "backPain") val = raw === "1";
    else if (last === "backPainType") {
      G.body.backPain = !!raw;
      val = raw;
    }
    else if (last === "discRear") val = raw === "1";
    else if (last === "name" || last === "flex" || last === "hands" || last === "aero" || last === "type" || path === "color") val = raw;
    else {
      val = parseFloat(raw);
      if (!isFinite(val)) val = 0;
      val = val / (scale || 1);
    }
    obj[last] = val;
    // 身長・体重は走行計算の設定にも反映
    if (keys[0] === "height" || keys[0] === "weight") {
      Store.setProfile({ heightCm: Math.round(G.body.height * 100), weightKg: G.body.weight });
    }
  }

  function changed(rebuild3D = true) {
    save();
    renderSummary();
    if (rebuild3D) refresh3D();
  }

  // 相棒のカードを押すと、3Dで見る(js/garage/monview.js)
  const monView = (e) => {
    const v = e.target.closest("[data-mon-view]");
    if (!v || typeof MonView === "undefined") return false;
    if (e.type === "keydown") {
      if (e.key !== "Enter" && e.key !== " ") return false;
      e.preventDefault();
    }
    MonView.open(v.dataset.monView, v);
    return true;
  };
  el.addEventListener("keydown", monView);
  el.addEventListener("click", (e) => {
    if (monView(e)) return;
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.findOne) {
      const it = Catalog.byId(t.dataset.findOne);
      if (!it) return;
      t.innerHTML = "⏳<small>探しています</small>";
      t.disabled = true;
      return AI.findImage(it.id, it.name)
        .catch(() => null)
        .then(() => document.querySelectorAll(`[data-prod="${it.id}"]`).forEach((x) => (x.innerHTML = x.classList.contains("g-pc-img") ? partPhoto(it) + `<label class="g-pc-ph" title="写真を付ける">📷<input type="file" accept="image/*" data-prod-photo="${it.id}" hidden /></label>` : prodImg(it))));
    }
    if (t.id === "lf-web") return searchWebPhotos();
    if (t.dataset.webPick && libForm && libForm.web) {
      const it = libForm.web.items[+t.dataset.webPick];
      if (!it) return;
      t.disabled = true;
      return photoFromUrl(it.url).catch(() => alert("この写真を取り込めませんでした"));
    }
    if (t.id === "lf-url") {
      const u = prompt("画像のURL(https://…で始まるもの)を貼り付けてください");
      if (!u || !/^https?:\/\//.test(u.trim())) return;
      return photoFromUrl(u.trim()).catch(() => alert("この画像を取り込めませんでした。画像を長押しして「画像をコピー」し、「📋 コピーした画像を貼る」を試してください"));
    }
    if (t.id === "lf-clip") {
      if (!navigator.clipboard || !navigator.clipboard.read) return alert("この端末では、ここから貼り付けられません。入力欄を長押しして「ペースト」してください");
      return navigator.clipboard
        .read()
        .then(async (items) => {
          for (const it of items) {
            const type = it.types.find((x) => /^image\//.test(x));
            if (type) return setFormPhoto(await it.getType(type));
          }
          alert("コピーした画像が見つかりませんでした。画像を長押し(右クリック)して「画像をコピー」してください");
        })
        .catch(() => alert("貼り付けを許可してください(またはパソコンなら Ctrl+V で貼り付けられます)"));
    }
    if (t.dataset.decalLib) {
      openLibForm(null, t.dataset.decalLib);
      return startDecal();
    }
    // ---- 組み合わせ表 ----
    // 「装着済み」の列を開く・たたむ
    if (t.dataset.mxFold != null) {
      mxCurOpen = t.dataset.mxFold === "1";
      try {
        localStorage.setItem("garage_mx_cur", mxCurOpen ? "1" : "0");
      } catch (e) {}
      return renderPanel();
    }
    if (t.dataset.cell) return openCell(t.dataset.cell, t.dataset.k, t.dataset.cand);
    if (t.hasAttribute("data-cell-close")) {
      cell = null;
      return renderPanel();
    }
    // ---- 写真でパーツ登録 ----
    if (t.dataset.quick === "ai") {
      quick.aiOpen = !quick.aiOpen;
      return renderPanel();
    }
    if (t.dataset.quick === "ai-save") {
      const k = ((document.getElementById("ai-key") || {}).value || "").trim();
      if (k && !/^sk-ant-/.test(k)) return alert("sk-ant- で始まるキーを貼り付けてください");
      if (!k && !AI.ready) return alert("APIキーを貼り付けてください");
      if (k) AI.setKey(k);
      const m = document.querySelector("[data-ai-model]:checked");
      AI.setOpts({ model: m ? m.dataset.aiModel : AI.opts.model, search: !!(document.getElementById("ai-search") || {}).checked });
      quick.aiOpen = false;
      return renderPanel();
    }
    if (t.dataset.quick === "ai-off") {
      AI.setKey("");
      return renderPanel();
    }
    if (t.dataset.quick === "commit") return quickCommit();
    if (t.dataset.quick === "clear") {
      quick.entries = [];
      return renderPanel();
    }
    // ---- 店員さん ----
    if (t.dataset.hearBudget) {
      document.getElementById("hear-budget").value = t.dataset.hearBudget;
      document.querySelectorAll("[data-hear-budget]").forEach((x) => x.classList.toggle("on", x === t));
      return;
    }
    if (t.dataset.clerk === "plan") {
      readHearing();
      clerkState().editing = false;
      changed(false);
      renderPanel();
      if (has3D) View3D.waveClerk();
      return;
    }
    if (t.dataset.clerkSkip || t.dataset.clerkAdd) {
      const h = clerkState().hearing;
      h.choices = h.choices || {};
      if (t.dataset.clerkSkip) h.choices[t.dataset.clerkSkip] = "none";
      else h.choices[t.dataset.clerkAdd] = t.dataset.item;
      changed(false);
      return renderPanel();
    }
    if (t.dataset.clerk === "auto") {
      delete clerkState().hearing.choices;
      changed(false);
      return renderPanel();
    }
    if (t.dataset.clerk === "edit") {
      clerkState().editing = true;
      return renderPanel();
    }
    if (t.dataset.shopDel) {
      const x = G.shops.find((s) => s.id === t.dataset.shopDel);
      if (!x || !confirm(`「${x.name}」をリストから消しますか?`)) return;
      G.shops = G.shops.filter((s) => s !== x);
      changed(false);
      return renderPanel();
    }
    if (t.dataset.shop) {
      const a = t.dataset.shop;
      if (a === "new") shopForm = { name: "", addr: "", tel: "", note: "" };
      else if (a === "cancel") shopForm = null;
      else if (a === "restore") {
        for (const d of Shops.DEFAULTS) if (!G.shops.some((s) => s.id === d.id)) G.shops.push(JSON.parse(JSON.stringify(d)));
        changed(false);
      } else if (a === "save") {
        const v = (id) => document.getElementById(id).value.trim();
        if (!v("shop-name")) return alert("店名を入れてください");
        G.shops.push({ id: "u" + Date.now().toString(36), name: v("shop-name"), addr: v("shop-addr"), tel: v("shop-tel"), note: v("shop-note"), tags: [] });
        shopForm = null;
        changed(false);
      }
      return renderPanel();
    }
    if (t.dataset.meas) {
      if (t.dataset.meas === "clear") G.measured = null;
      else {
        const kg = parseFloat(document.getElementById("meas-kg").value);
        if (!(kg >= 3 && kg <= 30)) return alert("重さを kg で入れてください(例: 8.6)");
        setMeasured(kg, document.getElementById("meas-noacc").checked);
      }
      changed(false);
      return renderAll();
    }
    if (t.dataset.mon) return monAction(t.dataset.monId, t.dataset.mon);
    if (t.dataset.rank === "calc") {
      t.textContent = "計算しています…";
      t.disabled = true;
      openFolds.add("rank");
      return void setTimeout(() => {
        rankPlan = computeRankPlan();
        renderPanel();
      }, 30);
    }
    if (t.dataset.rankApply && rankPlan) {
      const r = rankPlan.rows.find((x) => x.key === t.dataset.rankApply);
      if (!r || !confirm("いまのNEWを、この構成に入れ替えますか?")) return;
      const nx = JSON.parse(JSON.stringify(r.b));
      nx.name = "ランクA・Sの構成";
      G.builds.next = nx;
      G.active = "next";
      changed();
      renderAll();
      return refresh3D();
    }
    if (t.dataset.catDel || t.dataset.catRestore) {
      const id = t.dataset.catDel || t.dataset.catRestore;
      const it = Catalog.byId(id);
      const set = new Set(G.catalogHidden || []);
      if (t.dataset.catDel) {
        if (!confirm(`「${it ? it.name : id}」を図鑑から消しますか?(下の「消したパーツ」からいつでも戻せます)`)) return;
        set.add(id);
      } else set.delete(id);
      G.catalogHidden = [...set];
      save();
      return renderPanel();
    }
    if (t.dataset.curfix) {
      const f = G.currentFix;
      if (t.dataset.curfix === "undo" && f.prev) {
        G.builds.current = f.prev;
        f.prev = null;
        f.undone = true;
        setMeasured(f.kg, true);
      }
      if (t.dataset.curfix === "hide") f.dismissed = true;
      save();
      return renderAll();
    }
    if (t.dataset.chatrec) {
      if (t.dataset.chatrec === "undo" && G.chatRec.prevNext) {
        G.builds.next = G.chatRec.prevNext;
        G.chatRec.undone = true;
        G.chatRec.prevNext = null;
      }
      if (t.dataset.chatrec === "hide") G.chatRec.dismissed = true;
      save();
      return renderAll();
    }
    if (t.dataset.scan) {
      const a = t.dataset.scan;
      if (a === "toggle") {
        G.scan.on = !G.scan.on;
        save();
        return scanShow(G.scan.on);
      }
      if (a === "delete") return scanDelete();
      return scanAdjust(a);
    }
    if (t.dataset.ladder != null) {
      const L = ladderOf();
      const upto = L.steps.slice(0, +t.dataset.ladder + 1);
      if (!upto.length || !confirm(`いまのバイク(装着済み)をもとに、上から${upto.length}点を付けたNEWを組みます。今のNEWの構成は置き換わります。よろしいですか?`)) return;
      const nx = JSON.parse(JSON.stringify(G.builds.current));
      nx.name = `コスパ順 ${upto.length}点`;
      for (const x of upto) Catalog.apply(nx, x.item);
      const top = upto.slice().sort((a, b) => b.cost - a.cost)[0];
      G.active = "current";
      equip({ slot: top.item.slot, name: `コスパ順 ${upto.length}点`, price: upto.reduce((a, x) => a + Catalog.cost(x.item), 0) }, () => {
        G.builds.next = nx;
        G.active = "next";
      });
      changed();
      return renderAll();
    }
    if (t.dataset.clerk === "build") {
      // いまのバイクをもとに、おすすめをぜんぶ付けたNEWを組む
      const plan = clerkContext().plan;
      if (!plan || !plan.items.length) return;
      if (!confirm("いまのバイク(装着済み)をもとに、おすすめのパーツをぜんぶ付けたNEWを組みます。今のNEWの構成は置き換わります。よろしいですか?")) return;
      const nx = JSON.parse(JSON.stringify(G.builds.current));
      nx.name = "店員さんのおすすめ";
      for (const x of plan.items) Catalog.apply(nx, x.item);
      const top = plan.items.slice().sort((a, b) => b.cost - a.cost)[0];
      G.active = "current";
      equip({ slot: top && top.item.slot, name: `フルアセンブル ${plan.items.length}点`, price: plan.items.reduce((a, x) => a + Catalog.cost(x.item), 0) }, () => {
        G.builds.next = nx;
        G.active = "next";
      });
      changed();
      renderAll();
      return;
    }
    if (t.dataset.clerkNext || t.dataset.clerkBought || t.dataset.catPut) {
      const it = Catalog.byId(t.dataset.clerkNext || t.dataset.clerkBought || t.dataset.catPut);
      if (!it) return;
      equip({ slot: it.slot, name: it.name, price: Catalog.cost(it) }, () => {
        if (t.dataset.catPut) Catalog.apply(B(), it);
        else Catalog.apply(G.builds.next, it);
        if (t.dataset.clerkBought) Catalog.apply(G.builds.current, it);
        if (!t.dataset.catPut) G.active = t.dataset.clerkBought ? "current" : "next";
      });
      selected = it.slot;
      changed();
      renderAll();
      if (has3D) View3D.highlight(selected, true);
      return;
    }
    if (t.dataset.maintSelf) {
      const c = clerkState(), id = t.dataset.maintSelf;
      const m = Clerk.MAINT.find((x) => x.id === id) || {};
      c.maint[id] = { km: Clerk.totalKm(Store.rides), at: Date.now(), self: true };
      if (m.fee) (c.diyLog = c.diyLog || []).push({ id, at: Date.now(), yen: m.fee });
      changed(false);
      return renderPanel();
    }
    if (t.dataset.diySet) {
      const c = clerkState(), id = t.dataset.diySet;
      const set = new Set(ownedSets(c).map((x) => x.id));
      set.has(id) ? set.delete(id) : set.add(id);
      c.toolSets = [...set];
      changed(false);
      return renderPanel();
    }
    if (t.dataset.diyTool) {
      const c = clerkState(), id = t.dataset.diyTool;
      const set = new Set(c.tools || []);
      set.has(id) ? set.delete(id) : set.add(id);
      c.tools = [...set];
      changed(false);
      return renderPanel();
    }
    if (t.dataset.maint) {
      clerkState().maint[t.dataset.maint] = { km: Clerk.totalKm(Store.rides), at: Date.now() };
      changed(false);
      return renderPanel();
    }
    if (t.id === "bubble-x") {
      clerkState().bubbleHidden = new Date().toDateString();
      changed(false);
      return renderBubble();
    }
    // ---- マイパーツ ----
    if (t.hasAttribute("data-lib-new")) return openLibForm(t.dataset.libNew || selected || "wheels", null);
    if (t.dataset.libEdit) return openLibForm(null, t.dataset.libEdit);
    if (t.dataset.libAdd) {
      const it = libItem(t.dataset.libAdd);
      if (!it) return;
      equip({ slot: it.slot, name: "＋ " + Library.displayName(it) }, () => {
        Library.addComponent(G.builds[t.dataset.target], it);
        G.active = t.dataset.target;
      });
      selected = it.slot;
      changed();
      renderAll();
      if (has3D) View3D.highlight(selected, true);
      return;
    }
    if (t.dataset.misfitMove) {
      const it = libItem(t.dataset.misfitMove);
      if (!it) return;
      const name = Library.displayName(it);
      moveLib(it.id, t.dataset.to);
      changed();
      renderAll();
      alert(`「${name}」を${Parts.slotName(t.dataset.to)}のマイパーツに移しました。付けるときは${Parts.slotName(t.dataset.to)}のマスから選んでください。`);
      return;
    }
    if (t.dataset.compDel != null && cell) {
      Library.removeComponent(G.builds[cell.k], cell.slot, +t.dataset.compDel, G.library);
      changed();
      return renderAll();
    }
    if (t.dataset.libSide) {
      const it = libItem(t.dataset.libId);
      if (!it) return;
      // 前後のどちらに使うパーツかを覚えておく(次からは写真・手入力の登録でもその側に付く)
      it.specs = Object.assign({}, it.specs, { side: t.dataset.libSide === "pair" ? "pair" : t.dataset.libSide });
      Library.syncAll(G, it);
      const label = { front: "フロント", rear: "リア", pair: "前後" }[t.dataset.libSide];
      equip({ slot: it.slot, name: `${label}: ${Library.displayName(it)}` }, () => {
        Library.apply(G.builds[t.dataset.target], it);
        G.active = t.dataset.target;
      });
      selected = it.slot;
      changed();
      renderAll();
      if (has3D) View3D.highlight(selected, true);
      return;
    }
    if (t.dataset.libPut) {
      const it = libItem(t.dataset.libPut);
      if (!it) return;
      equip({ slot: it.slot, name: Library.displayName(it) }, () => {
        Library.apply(G.builds[t.dataset.target], it);
        G.active = t.dataset.target;
      });
      selected = it.slot;
      changed();
      renderAll();
      if (has3D) View3D.highlight(selected, true);
      return;
    }
    if (t.id === "lf-parse") {
      const r = Library.parse(libForm.slot, libForm.paste);
      if (r.g) libForm.g = r.g;
      Object.assign(libForm.specs, r.specs);
      libForm.note = r.found.length ? `読み取った項目: ${r.found.join(" / ")}。内容を確かめてから保存してください。` : "数値を読み取れませんでした。重量(g)や寸法(mm)が書かれた部分を貼り付けてください。";
      return renderPanel();
    }
    if (t.id === "lf-decal") return startDecal();
    if (t.id === "lf-decal-off") {
      libForm.decal = null;
      return renderPanel();
    }
    if (t.id === "lf-save") return saveLibForm(t.dataset.target || null);
    if (t.id === "lf-save-only") return saveLibForm(null);
    if (t.id === "lf-cancel") {
      libForm = null;
      return renderPanel();
    }
    if (t.id === "lf-delete") {
      if (!confirm("このマイパーツを削除しますか?(付けているバイクのパーツは、数値をそのまま残します)")) return;
      const id = libForm.id;
      const it = libItem(id);
      if (it && it.photoId) Library.deletePhoto(it.photoId);
      G.library = G.library.filter((x) => x.id !== id);
      Library.unlinkAll(G, id);
      libForm = null;
      changed(false);
      return renderPanel();
    }
    if (t.id === "lib-export") return exportLibrary();
    if (t.id === "paste-toggle") {
      pasteOpen = !pasteOpen;
      return renderPanel();
    }
    if (t.id === "paste-read") return startImportText(document.getElementById("paste-table").value);
    if (t.id === "imp-apply" || t.id === "imp-apply-next") return applyImport(t.dataset.target, document.getElementById("imp-unmount").checked);
    if (t.id === "imp-only") return applyImport(null, false);
    if (t.id === "imp-cancel") {
      importRev = null;
      return renderPanel();
    }
    if (t.dataset.build) {
      G.active = t.dataset.build;
      suggestion = null;
      save();
      renderAll();
      refresh3D();
    } else if (t.dataset.tab === "clerk") {
      openClerk();
    } else if (t.dataset.tab) {
      tab = t.dataset.tab;
      // フィッティングと空力はライダーを乗せて見る
      if ((tab === "fit" || tab === "aero") && mode !== "ride") setMode("ride");
      if (tab === "parts" && mode !== "mechanic") setMode("mechanic");
      renderTabs();
      renderTools();
      renderPanel();
      renderBubble();
      window.scrollTo({ top: document.getElementById("tabs").offsetTop - 60, behavior: "smooth" });
    } else if (t.dataset.tool) {
      const k = t.dataset.tool;
      if (k === "movie") return openMovie();
      if (k === "scan") {
        G.scan.on = !G.scan.on;
        save();
        return scanShow(G.scan.on);
      }
      if (k === "mode") setMode(mode === "ride" ? "mechanic" : "ride");
      if (k === "explode") {
        exploded = !exploded;
        if (has3D) View3D.setExploded(exploded);
        viewIdx = exploded ? 1 : 0;
      }
      if (k === "pedal") {
        pedaling = !pedaling;
        if (has3D) View3D.setPedaling(pedaling);
      }
      if (k === "flow") {
        flow = !flow;
        if (has3D) View3D.setFlow(flow);
      }
      if (k === "view") {
        viewIdx = (viewIdx + 1) % VIEWS.length;
        if (has3D) View3D.setView(VIEWS[viewIdx].id);
      }
      if (k === "sound") Sfx.setMuted(!Sfx.muted);
      if (k === "pbike" && has3D) {
        pbikeOn = !pbikeOn;
        try {
          localStorage.setItem("garage_pbike2", pbikeOn ? "1" : "0");
        } catch (e) {}
        View3D.setPhotoBike(pbikeOn);
      }
      if (k === "photo" && has3D) {
        photoOn = !photoOn;
        // 写真モードは止まった姿を描く(ペダル・空気の流れは止める)
        if (photoOn && pedaling) (pedaling = false), View3D.setPedaling(false);
        View3D.setPhotoreal(photoOn, photoStatus);
      }
      renderTools();
    } else if (t.dataset.slot) {
      selected = selected === t.dataset.slot ? null : t.dataset.slot;
      if (has3D) {
        if (selected) View3D.highlight(selected, true);
        else View3D.clearHighlight();
      }
      renderPanel();
    } else if (t.dataset.mount) {
      const id = t.dataset.mount;
      const p = B().parts[id];
      if (!p) return;
      const mounting = p.mounted === false;
      p.mounted = mounting;
      save();
      renderSummary();
      renderPanel();
      if (has3D) {
        if (mounting) {
          refresh3D();
          requestAnimationFrame(() => requestAnimationFrame(() => View3D.animateMount(id, true)));
        } else {
          View3D.animateMount(id, false);
          setTimeout(refresh3D, 600);
        }
      }
    } else if (t.dataset.hands) {
      B().pos.hands = t.dataset.hands;
      changed();
      renderPanel();
    } else if (t.id === "ms-standing" || t.id === "ms-riding") {
      startMeasure(t.id === "ms-standing" ? "standing" : "riding");
    } else if (t.id === "ms-apply") {
      const v = G.measure.standing.values;
      for (const k of ["inseam", "thighLen", "shankLen", "torsoLen", "upperArmLen", "forearmLen", "arm"]) G.body[k] = Math.round(v[k] * 1000) / 1000;
      G.measure.standing.applied = true;
      suggestion = null;
      changed();
      renderPanel();
    } else if (t.id === "ms-elbow") {
      B().pos.elbow = Math.max(0, Math.round(G.measure.riding.angles.elbow));
      changed();
      renderPanel();
    } else if (t.id === "calib" || t.id === "calib-reset") {
      const pos = B().pos;
      if (t.id === "calib-reset") Object.assign(pos, { reachAdj: 0, dropAdj: 0 });
      else {
        if (!(pos.measDist > 0.3 && pos.measDist < 0.9)) return alert("サドル先端〜ブラケットの距離を mm で入れてください(例: 520)");
        const adj = Fit.calibrate(B().geo, pos, pos.measDist, pos.measDrop || 0);
        Object.assign(pos, adj);
      }
      suggestion = null;
      changed();
      renderAll();
    } else if (t.id === "optimize") {
      runOptimize();
      renderPanel();
    } else if (t.id === "apply-sug" || t.id === "apply-sug-next") {
      const target = t.id === "apply-sug" ? G.active : "next";
      if (t.id === "apply-sug-next" && G.active === "current") {
        G.builds.next = JSON.parse(JSON.stringify(G.builds.current));
        G.builds.next.name = "NEW";
      }
      Object.assign(G.builds[target].pos, suggestion.pos);
      suggestion = null;
      if (target === "next") G.active = "next";
      changed();
      renderAll();
    } else if (t.id === "copy-to-next") {
      if (!confirm("NEWの構成を、装着済みと同じにしますか?")) return;
      G.builds.next = JSON.parse(JSON.stringify(G.builds.current));
      G.builds.next.name = "NEW";
      changed();
      renderAll();
    } else if (t.id === "promote") {
      if (!confirm("NEWの構成を装着済みにしますか?(いまの装着済みの構成は上書きされます)")) return;
      G.builds.current = JSON.parse(JSON.stringify(G.builds.next));
      G.builds.current.name = "いまのバイク";
      changed();
      renderAll();
    } else if (t.id === "use-ride") {
      const a = calc("current");
      Store.setProfile({ bikeKg: Math.round(a.bikeKg * 100) / 100, cdaCustom: Math.round(a.fit.cda.total * 1000) / 1000, useGarage: true });
      alert(`走行計算に使う値を、バイク ${a.bikeKg.toFixed(2)}kg・CdA ${a.fit.cda.total.toFixed(3)} にしました`);
      renderPanel();
    }
  });

  // 入力欄・選択欄の変更
  // マイパーツの入力欄(描き直さずにフォームの内容だけ更新する)
  // マイパーツの入力中に画像を貼り付けたら(Ctrl+V など)、その写真にする
  document.addEventListener("paste", (e) => {
    if (!libForm || !e.clipboardData) return;
    const item = [...e.clipboardData.items].find((x) => /^image\//.test(x.type));
    if (!item) return;
    e.preventDefault();
    setFormPhoto(item.getAsFile());
  });

  // 下からの画面の「細かく」を開いたままにする
  el.addEventListener(
    "toggle",
    (e) => {
      if (e.target.id === "mx-edit") sheetEdit = e.target.open;
      if (e.target.id === "g-data") dataOpen = e.target.open;
    },
    true
  );

  el.addEventListener("input", (e) => {
    const t = e.target;
    if (t.dataset.imp && importRev) {
      const row = importRev.rows[+t.dataset.i];
      if (t.dataset.imp === "name") row.name = t.value;
      if (t.dataset.imp === "g") row.g = parseFloat(t.value) || 0;
      return;
    }
    if (!libForm) return;
    if (t.dataset.lf && t.dataset.lf !== "slot") libForm[t.dataset.lf] = t.value;
    if (t.dataset.lfSpec) libForm.specs[t.dataset.lfSpec] = t.value;
  });

  // パーツ図鑑のジャンルの開け閉めを覚えておく(描き直しても開いたまま)
  el.addEventListener(
    "toggle",
    (e) => {
      const d = e.target;
      if (d.id === "g-fold") return void (foldOpen = d.open);
      if (d.dataset && d.dataset.fold) return void (d.open ? openFolds.add(d.dataset.fold) : openFolds.delete(d.dataset.fold));
      if (d.id === "g-trend") {
        try {
          localStorage.setItem(TREND_KEY, d.open ? "1" : "0");
        } catch (err) {}
        return;
      }
      if (!d.dataset || !d.dataset.catSec) return;
      if (d.open) catOpen.add(d.dataset.catSec);
      else catOpen.delete(d.dataset.catSec);
    },
    true
  );

  el.addEventListener("change", async (e) => {
    const t = e.target;
    if (t.dataset.prodPhoto) {
      const f = t.files && t.files[0];
      const id = t.dataset.prodPhoto;
      t.value = "";
      if (!f) return;
      try {
        const img = await createImageBitmap(f);
        const S = 480, k = Math.min(1, S / Math.max(img.width, img.height));
        const cv = document.createElement("canvas");
        cv.width = Math.round(img.width * k);
        cv.height = Math.round(img.height * k);
        cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
        ownPhotos[id] = cv.toDataURL("image/jpeg", 0.82);
        localStorage.setItem(PHOTO_KEY, JSON.stringify(ownPhotos));
      } catch (e) {
        alert("写真を保存できませんでした");
      }
      return renderPanel();
    }
    if (t.dataset.monFile) {
      const f = t.files && t.files[0];
      t.value = "";
      return monLoadFile(t.dataset.monFile, f);
    }
    if (t.id === "scan-file") {
      const f = t.files && t.files[0];
      t.value = "";
      return scanLoadFile(f);
    }
    if (t.dataset.shopMemo) {
      const x = (G.shops || []).find((s) => s.id === t.dataset.shopMemo);
      if (x) (x.memo = t.value.trim()), changed(false);
      return;
    }
    if (t.dataset.imp && importRev) {
      const row = importRev.rows[+t.dataset.i];
      if (t.dataset.imp === "include") row.include = t.checked;
      if (t.dataset.imp === "slot") row.slot = t.value;
      if (t.dataset.imp === "g") row.g = parseFloat(t.value) || 0;
      return renderPanel();
    }
    if (t.id === "imp-unmount") return;
    if (t.dataset.lf === "slot" && libForm) {
      libForm.slot = t.value;
      libForm.specs = {};
      return renderPanel();
    }
    if (t.dataset.lfSpec && libForm) {
      libForm.specs[t.dataset.lfSpec] = t.value;
      return;
    }
    if (t.dataset.lf) return;
    if (t.id === "lf-photo" && t.files && t.files[0] && libForm) return setFormPhoto(t.files[0]);
    if (t.id === "quick-files" && t.files && t.files.length) return quickAdd([...t.files]);
    if (t.id === "quick-files-slot" && t.files && t.files.length) {
      quick.target = cell ? cell.k : quick.target;
      cell = null;
      window.scrollTo({ top: document.getElementById("tabs").offsetTop - 60, behavior: "smooth" });
      return quickAdd([...t.files], t.dataset.hint);
    }
    if (t.id === "quick-target") return void (quick.target = t.value);
    if (t.dataset.q) {
      const e = quick.entries[+t.dataset.i];
      if (!e) return;
      if (t.dataset.q === "include") e.include = t.checked;
      else if (t.dataset.q === "weight_g") e.res.weight_g = parseFloat(t.value) || 0;
      else e.res[t.dataset.q] = t.value;
      if (t.dataset.q === "slot" || t.dataset.q === "include") renderPanel();
      return;
    }
    if (t.id === "lib-import" && t.files && t.files[0]) return importLibrary(t.files[0]);
    if (t.dataset.clerkAlt) {
      const h = clerkState().hearing;
      h.choices = Object.assign(h.choices || {}, { [t.dataset.clerkAlt]: t.value });
      changed(false);
      return renderPanel();
    }
    if (t.dataset.libPick) {
      const it = libItem(t.value);
      if (!it) return;
      equip({ slot: it.slot, name: Library.displayName(it) }, () => Library.apply(B(), it));
      changed();
      renderPanel();
      if (has3D) View3D.highlight(selected, false);
      return;
    }
    if (t.dataset.preset) {
      const i = t.value;
      if (i === "") return;
      const id = t.dataset.preset;
      const keep = B().parts[id] && B().parts[id].mounted;
      equip({ slot: id, name: Parts.PRESETS[id][+i].name }, () => {
        B().parts[id] = JSON.parse(JSON.stringify(Parts.PRESETS[id][+i]));
        if (keep === false) B().parts[id].mounted = false;
      });
      changed();
      renderPanel();
      if (has3D && selected) View3D.highlight(selected, false);
      return;
    }
    if (!t.dataset.path) return;
    if (t.dataset.path === "measureCrank") {
      if (G.measure && G.measure.riding) {
        G.measure.riding.crank = +t.value;
        save();
        renderPanel();
      }
      return;
    }
    // マイパーツを付けた部位を手で書き換えたら、マイパーツとのつながりを外す(その部位だけの値になる)
    const pm = t.dataset.path.match(/^parts\.(\w+)\./);
    if (pm && B().parts[pm[1]]) {
      delete B().parts[pm[1]].libId;
      if (/\.(g|name)$/.test(t.dataset.path)) delete B().parts[pm[1]].components, delete B().parts[pm[1]].shop; // まとめたパーツの内訳・カタログの値段も外す
    }
    setPath(t.dataset.path, t.value, parseFloat(t.dataset.scale || "1"));
    if (t.dataset.path.startsWith("body.") || t.dataset.path === "goal") suggestion = null;
    changed();
    // 名前の入力中以外は、値に応じて表示を更新する
    if (t.type !== "text") renderPanel();
    else renderPanel();
  });

  function setMode(m) {
    mode = m;
    if (m !== "ride") flow = false;
    if (has3D) {
      View3D.setRider(m === "ride");
      View3D.setFlow(flow);
    }
    renderTools();
    renderBubble();
  }

  // ほかの端末で変えたガレージが届いたら、読み直して描き直す(入力中は待つ)
  if (typeof Sync !== "undefined")
    Sync.onUpdate((e) => {
      if (!(e.changed && (e.changed.includes("garage") || e.changed.includes("profile"))) && !e.photos) return;
      const a = document.activeElement;
      if (a && /INPUT|SELECT|TEXTAREA/.test(a.tagName) && !e.photos) return;
      if (e.changed && e.changed.includes("garage")) G = loadGarage();
      renderAll();
      refresh3D();
    });

  renderAll();
  refresh3D();
  save();
})();
