// おすすめパーツのカタログ: 具体的なモデル名・重さ・新品価格・中古相場の目安。
// 重さはメーカー公称値などの目安(サイズ・年式で変わる)。価格は 2026年10月時点の目安で、
// 中古は状態・付属品で大きく変わる。中古で買いにくい消耗品(タイヤ・チューブ)は used: null。
// 2026年12月の見直し: タイヤに Panaracer AGXERO(エージーゼロ・2026年の新製品)を追加。値段はパナレーサーの税込参考価格(1本7,920円)。
//   AGILEST の転がりの軽さとグリップのまま、パンクに強くしたもの。いったん入れた AGILEST LIGHT は、パンクに弱いので外した。
//   リムブレーキのホイールは、今のおすすめ(WH-9000-C24-CL)より軽い新しいものは見つからなかった。
// 2026年12月8日: C24 と比べる候補を3つ足した(WH-R9100-C24-CL・WH-9000-C35-CL・シャマルウルトラ C17)。どれも C24 より重く、「C24 より上」ではなく性格ちがい。
//   重さ: R9100-C24 はシマノ公表の平均(前618g+後835g)、C35 はお店の仕様表(1,488g)、シャマルはメーカー公称(1,449g。資料により 1,435〜1,495g)。
//   中古の値段: ヤフオクの落札履歴(2026年12月に検索で確認。件数は 8〜17件と少なめ・前後セット以外がまじる)。C35 は平均約4.5万円、R9100-C24 は中央が約5.2万円、シャマル C17 は 3.5万〜7万円。
// 2026年12月8日(2): ホイールの重さに、付属のクイックリリース(鉄・前後で約130g)を足すようにした(qr)。
//   メーカー公表の重さは、クイックなしの数字(road.cc の実測: C24 は前601g+後820g=1,421g「リムテープ・クイックなし」、公表は 1,389g)。
//   これまでは公表値をそのまま入れていたので、ホイールを替えた構成が、クイックの分だけ軽く出ていた。チタンQR(−70g)は、この付属品との差。
//
// kind: "swap" = その部位をまるごと替える(g はその部位の重さ)
// qr: ホイールに付いてくるクイックリリースの重さ(g)。読みこむときに g に足す(公表の重さは gBare に残す)
//       "delta" = 部位の一部だけ替える(deltaG は軽くなる重さ。グループセットのクランクなど)
// tags: light(軽さ) / comfort(乗り心地・腰) / speed(速さ・転がり) / commute(通勤の扱いやすさ・パンクしにくさ)
// score: 各目的への効き目(0〜3)

const Catalog = (() => {
  const ITEMS = [
    // ---------- ホイール(リムブレーキ・シマノ10/11速) ----------
    {
      id: "w-racing5", slot: "wheels", kind: "swap", name: "FULCRUM Racing 5 (リムブレーキ)", g: 1645, qr: 130,
      attrs: { rimFront: 24, rimRear: 27, discRear: false }, price: 45000, used: [12000, 22000],
      score: { light: 1, speed: 1, commute: 2 }, note: "丈夫で、通勤にも使いやすい定番のアルミホイール",
    },
    {
      id: "w-zonda", slot: "wheels", kind: "swap", name: "Campagnolo ZONDA C17 (リムブレーキ)", g: 1596, qr: 130,
      attrs: { rimFront: 24, rimRear: 27, discRear: false }, price: 75780, used: [17500, 30000],
      score: { light: 2, speed: 2, commute: 2 }, note: "中古の数が多く、値段の割に軽くて回りが軽い",
    },
    {
      id: "w-racing3", slot: "wheels", kind: "swap", name: "FULCRUM Racing 3 (リムブレーキ)", g: 1550, qr: 130,
      attrs: { rimFront: 24, rimRear: 27, discRear: false }, price: 85000, used: [18000, 40000],
      score: { light: 2, speed: 2, commute: 1 }, note: "ZONDAより少し軽く、加速がよい",
    },
    {
      id: "w-racingzero", slot: "wheels", kind: "swap", name: "FULCRUM Racing Zero (リムブレーキ・アルミ)", g: 1520, qr: 130,
      attrs: { rimFront: 24, rimRear: 27, discRear: false }, price: 140000, used: [30000, 70000],
      score: { light: 3, speed: 3, commute: 1 }, note: "アルミリムの最上級。硬くて反応がよく、こぎ出しが軽い。乗り心地は硬めなので28Cタイヤと合わせると腰にやさしい。「ナイト」(専用シュー)と「カーボン」は別物なので注意",
    },
    {
      id: "w-rs81", slot: "wheels", kind: "swap", name: "SHIMANO WH-RS81-C24-CL", g: 1502, qr: 130,
      attrs: { rimFront: 24, rimRear: 24, discRear: false }, price: 90000, used: [30000, 50000],
      score: { light: 2, speed: 2, commute: 1 }, note: "カーボン補強のリムで、乗り心地もよい",
    },
    {
      id: "w-9000c24", slot: "wheels", kind: "swap", name: "SHIMANO DURA-ACE WH-9000-C24-CL", g: 1386, qr: 130,
      attrs: { rimFront: 24, rimRear: 24, discRear: false }, price: 150000, used: [40000, 70000],
      score: { light: 3, speed: 2, commute: 0 }, note: "リムブレーキの軽量ホイールの最上位クラス。ブレーキ面がアルミの中では、いちばん軽い部類。登りと信号からの加速向き",
    },
    {
      id: "w-r9100c24", slot: "wheels", kind: "swap", name: "SHIMANO DURA-ACE WH-R9100-C24-CL", g: 1453, qr: 130,
      attrs: { rimFront: 21, rimRear: 24, discRear: false }, price: 160000, used: [42000, 70000],
      score: { light: 3, speed: 2, commute: 0 }, note: "WH-9000-C24 の次の型(2016年〜)。リムの作りはほぼ同じで、公表の重さは少し重い。年式が新しい分、状態のよい中古を探しやすい",
    },
    {
      id: "w-9000c35", slot: "wheels", kind: "swap", name: "SHIMANO DURA-ACE WH-9000-C35-CL", g: 1488, qr: 130,
      attrs: { rimFront: 35, rimRear: 35, discRear: false }, price: 190000, used: [40000, 65000],
      score: { light: 2, speed: 3, commute: 0 }, note: "C24 と同じ作りで、リムが35mmと高い。約100g重いが、平地で速さを保ちやすい。横風は少し受ける。ブレーキ面はアルミ",
    },
    {
      id: "w-shamal-c17", slot: "wheels", kind: "swap", name: "Campagnolo SHAMAL ULTRA C17 (リムブレーキ・シマノ用フリー)", g: 1449, qr: 130,
      attrs: { rimFront: 24, rimRear: 27, discRear: false }, price: 180000, used: [35000, 70000],
      score: { light: 3, speed: 3, commute: 1 }, note: "アルミリムの最上級。C24 より約60g重いが、かたくて反応がよい。リムの内幅が17mmで、25〜28Cのタイヤと合う。中古は「シマノ用フリー」を選ぶ(カンパ用フリーは付かない)",
    },
    // ---------- タイヤ(前後2本) ----------
    {
      id: "t-agilest25", slot: "tires", kind: "swap", name: "Panaracer AGILEST 25C ×2", g: 380,
      attrs: { width: 25 }, price: 12000, used: null,
      score: { light: 2, speed: 2, commute: 1 }, note: "軽くて転がりがよい。国内で手に入りやすい",
    },
    {
      id: "t-agxero25", slot: "tires", kind: "swap", name: "Panaracer AGXERO 25C ×2", g: 440,
      attrs: { width: 25 }, price: 15840, used: null,
      score: { light: 1, speed: 2, commute: 2 }, note: "2026年の新しい上位モデル(エージーゼロ)。AGILEST の転がりの軽さとグリップのまま、パンクと減りに強くした。1本220gで、AGILEST 25C より前後で約60g重い",
    },
    {
      id: "t-agxero28", slot: "tires", kind: "swap", name: "Panaracer AGXERO 28C ×2", g: 460,
      attrs: { width: 28 }, price: 15840, used: null,
      score: { light: 1, speed: 2, comfort: 2, commute: 2 }, note: "AGXERO の28C(1本230g)。25Cより1本10g重いだけで、空気圧を下げられて段差がやわらぐ(腰にやさしい)",
    },
    {
      id: "t-gp5000-28", slot: "tires", kind: "swap", name: "Continental GRAND PRIX 5000 28C ×2", g: 480,
      attrs: { width: 28 }, price: 16000, used: null,
      score: { light: 1, speed: 3, comfort: 2, commute: 1 }, note: "転がりの軽さで定評がある。28Cは空気圧を下げられて腰にやさしい",
    },
    {
      id: "t-duro28", slot: "tires", kind: "swap", name: "Panaracer AGILEST DURO 28C ×2", g: 500,
      attrs: { width: 28 }, price: 12000, used: null,
      score: { comfort: 2, commute: 3, speed: 1 }, note: "パンクに強い通勤向け。28Cで段差の衝撃もやわらぐ",
    },
    // ---------- チューブ(前後2本) ----------
    {
      id: "u-purple", slot: "tubes", kind: "swap", name: "Panaracer PURPLE LITE (TPU) ×2", g: 72,
      price: 6000, used: null,
      score: { light: 3, speed: 1 }, note: "1本36g。ブチルの半分以下で、いちばん安く効く軽量化",
    },
    {
      id: "u-conti-tpu", slot: "tubes", kind: "swap", name: "Continental TPU Tube ×2", g: 70,
      price: 7000, used: null,
      score: { light: 3, speed: 1 }, note: "1本35g。バルブ長は60mm(リムの高さに合わせて選ぶ)",
    },
    // ---------- サドル ----------
    {
      id: "s-power-comp", slot: "saddle", kind: "swap", name: "SPECIALIZED Power Comp", g: 265,
      price: 15000, used: [4000, 7000],
      score: { comfort: 3, commute: 1 }, note: "先が短く、前傾しても股と腰が楽。腰痛のある人に定番",
    },
    {
      id: "s-power-expert", slot: "saddle", kind: "swap", name: "SPECIALIZED Power Expert", g: 225,
      price: 24000, used: [7000, 11000],
      score: { comfort: 3, light: 1 }, note: "Power Comp と同じ形で、レールが軽い",
    },
    {
      id: "s-slr-boost", slot: "saddle", kind: "swap", name: "selle ITALIA SLR Boost Superflow", g: 185,
      price: 30000, used: [8000, 13000],
      score: { light: 2, comfort: 1 }, note: "軽くて短め。穴あきで圧迫が少ない",
    },
    // ---------- シートポスト ----------
    {
      id: "p-ritchey-carbon", slot: "seatpost", kind: "swap", name: "RITCHEY WCS カーボン 1ボルト", g: 200,
      price: 18000, used: [6000, 10000],
      score: { light: 1, comfort: 2 }, note: "カーボンが振動を吸って腰の負担を減らす。径(30.9mmなど)をフレームに合わせる",
    },
    {
      id: "p-flexlogic", slot: "seatpost", kind: "swap", name: "RITCHEY WCS Carbon Link FlexLogic", g: 190,
      price: 30000, used: [10000, 16000],
      score: { comfort: 3, light: 1 }, note: "しなって突き上げを逃がす形。27.2mmなので、太いフレームにはシムを使う",
    },
    // ---------- ペダル ----------
    {
      id: "d-r550", slot: "pedals", kind: "swap", name: "SHIMANO PD-R550 (SPD-SL)", g: 310,
      price: 7000, used: [3000, 5000],
      score: { speed: 1, light: 1 }, note: "初めてのビンディングに",
    },
    {
      id: "d-r7000", slot: "pedals", kind: "swap", name: "SHIMANO 105 PD-R7000 (SPD-SL)", g: 265,
      price: 13000, used: [5000, 8000],
      score: { light: 2, speed: 2 }, note: "踏み面が広く、力が逃げにくい",
    },
    {
      id: "d-r8000", slot: "pedals", kind: "swap", name: "SHIMANO ULTEGRA PD-R8000 (SPD-SL)", g: 248,
      price: 20000, used: [7000, 11000],
      score: { light: 2, speed: 2 }, note: "105より少し軽い",
    },
    {
      id: "d-m8100", slot: "pedals", kind: "swap", name: "SHIMANO DEORE XT PD-M8100 (SPD・両面)", g: 342,
      price: 12000, used: [5000, 8000],
      score: { commute: 2, speed: 1 }, note: "両面SPDで、どちらの面でもはまる。靴が歩きやすい",
    },
    {
      id: "d-me700", slot: "pedals", kind: "swap", name: "SHIMANO PD-ME700 (SPD・片面フラット)", g: 380,
      price: 9000, used: [4000, 6000],
      score: { commute: 3 }, note: "歩きやすいSPDの靴でも、普通の靴でも乗れる。通勤向け",
    },
    // フォークはフレームとセット(同じモデル)で替えるので、単体ではおすすめしない
    // ---------- グループセット(一部だけ替える) ----------
    {
      id: "g-fc5700", slot: "groupset", kind: "delta", name: "クランク SHIMANO 105 FC-5700 + BB SM-BBR60", deltaG: 150, short: "105クランク(FC-5700)",
      price: 20000, used: [5000, 9000],
      score: { light: 1, speed: 1 }, needsShop: true,
      note: "四角軸のクランクから中空のホローテックIIに替える。フロントシングルならチェーンリングを1枚にして使う(FC-5700 は130BCDなので、付く歯は38T以上。110BCDのシングル用の歯を使うならコンパクトの FC-5750)。BB(約2,500円)は新品で",
    },
    {
      id: "g-chain", slot: "groupset", kind: "delta", name: "チェーン SHIMANO CN-HG95 (10速)", deltaG: 0, short: "新品チェーン(CN-HG95)",
      price: 3500, used: null,
      score: { speed: 1, commute: 1 }, maint: true,
      note: "伸びたチェーンを替えると変速が軽くなり、ギアも長持ちする(3,000〜5,000kmが目安)",
    },
    // ---------- 小物 ----------
    {
      id: "a-ti-qr", slot: "wheels", kind: "delta", name: "チタン クイックリリース 前後", deltaG: 70, short: "チタンQR", carry: true,
      price: 5000, used: null,
      score: { light: 1 }, note: "鉄の付属品(前後約130g)から約70g軽くなる、手軽な軽量化",
    },
  ];

  // ホイール: 公表の重さ(クイックなし)に、付属のクイックの重さを足す
  for (const it of ITEMS) if (it.qr) (it.gBare = it.g), (it.g += it.qr), (it.note += `。重さはクイック込み(公表 ${it.gBare.toLocaleString()}g+付属のクイック約${it.qr}g)`);

  const byId = (id) => ITEMS.find((x) => x.id === id) || null;
  const forSlot = (slot) => ITEMS.filter((x) => x.slot === slot);

  // 中古で買うときの目安(中央の値)。中古がなければ新品
  // スペック表(図鑑に出す。メーカー公称値などの目安で、年式・サイズで変わる)
  const W10 = "シマノ11速用(今の10速はスペーサー1.85mmで付く)";
  const SPECS = {
    "w-racing5": [["リム", "アルミ・内幅17mm"], ["リム高", "前24 / 後27mm"], ["タイヤ", "クリンチャー"], ["フリー", W10], ["ブレーキ", "リムブレーキ"]],
    "w-zonda": [["リム", "アルミ・内幅17mm"], ["リム高", "前24 / 後27mm"], ["スポーク", "後ろはG3組(左右非対称)"], ["タイヤ", "クリンチャー"], ["フリー", W10], ["ブレーキ", "リムブレーキ"]],
    "w-racing3": [["リム", "アルミ・内幅17mm"], ["リム高", "前24 / 後27mm"], ["スポーク", "アルミ・2:1組"], ["タイヤ", "クリンチャー/チューブレス(2-Way Fit)"], ["フリー", W10], ["ブレーキ", "リムブレーキ"]],
    "w-racingzero": [["リム", "アルミ・内幅17mm"], ["リム高", "前24 / 後27mm"], ["スポーク", "アルミ・2:1組"], ["タイヤ", "クリンチャー/チューブレス(2-Way Fit)"], ["フリー", W10], ["注意", "「ナイト」は専用シュー、「カーボン」は別物"]],
    "w-rs81": [["リム", "アルミ+カーボン(ラミネート)"], ["リム高", "24mm"], ["タイヤ", "クリンチャー"], ["フリー", W10], ["ブレーキ", "リムブレーキ"]],
    "w-9000c24": [["リム", "アルミ+カーボン(ラミネート)・内幅15mm"], ["リム高", "24mm"], ["グレード", "DURA-ACE"], ["タイヤ", "クリンチャー"], ["フリー", W10]],
    "w-r9100c24": [["リム", "アルミ+カーボン(ラミネート)・内幅15mm"], ["リム高", "前21 / 後24mm"], ["グレード", "DURA-ACE"], ["重さ", "前618g + 後835g(シマノ公表の平均)"], ["タイヤ", "クリンチャー"], ["フリー", W10], ["ブレーキ", "リムブレーキ"]],
    "w-9000c35": [["リム", "アルミ+カーボン(ラミネート)"], ["リム高", "35mm"], ["グレード", "DURA-ACE"], ["タイヤ", "クリンチャー"], ["フリー", W10], ["ブレーキ", "リムブレーキ(ブレーキ面はアルミ)"]],
    "w-shamal-c17": [["リム", "アルミ・内幅17mm"], ["リム高", "前24 / 後27mm"], ["スポーク", "アルミ・後ろはG3組"], ["タイヤ", "クリンチャー(2-Way Fit はチューブレスも)"], ["フリー", "シマノ用(HG)とカンパ用がある。シマノ用を選ぶ"], ["ブレーキ", "リムブレーキ"]],
    "t-agilest25": [["幅", "25C"], ["種類", "クリンチャー"], ["1本", "約190g"], ["向き", "軽さ・転がり重視"]],
    "t-agxero25": [["幅", "25C"], ["種類", "クリンチャー"], ["1本", "約220g"], ["空気圧", "最大850kPa"], ["パンク", "AGILEST より強い(貫通パンクの強さ+6%以上・メーカーの社内試験)"], ["色", "黒/黒・黒/アンバー"], ["向き", "軽さとパンクへの強さのバランス。通勤にも"]],
    "t-agxero28": [["幅", "28C"], ["種類", "クリンチャー"], ["1本", "約230g"], ["空気圧", "最大750kPa"], ["パンク", "AGILEST より強い(貫通パンクの強さ+6%以上・メーカーの社内試験)"], ["色", "黒/黒・黒/アンバー"], ["向き", "乗り心地(腰)とパンクへの強さ"]],
    "t-gp5000-28": [["幅", "28C"], ["種類", "クリンチャー"], ["1本", "約240g"], ["向き", "転がりの軽さ・乗り心地"]],
    "t-duro28": [["幅", "28C"], ["種類", "クリンチャー"], ["1本", "約250g"], ["向き", "パンクに強い・通勤"]],
    "u-purple": [["素材", "TPU"], ["1本", "約36g"], ["対応幅", "23〜32C"], ["バルブ", "仏式"]],
    "u-conti-tpu": [["素材", "TPU"], ["1本", "約35g"], ["バルブ", "仏式"]],
    "s-power-comp": [["形", "ショートノーズ・穴あき"], ["幅", "143 / 155mm"], ["レール", "クロモリ"], ["向き", "前傾で股が楽"]],
    "s-power-expert": [["形", "ショートノーズ・穴あき"], ["幅", "143 / 155mm"], ["レール", "チタン"]],
    "s-slr-boost": [["形", "ショート・穴あき(Superflow)"], ["レール", "チタン"], ["向き", "軽さ重視"]],
    "p-ritchey-carbon": [["素材", "カーボン"], ["径", "27.2mm"], ["固定", "1ボルト"]],
    "p-flexlogic": [["素材", "カーボン"], ["径", "27.2mm"], ["特長", "しなって振動をやわらげる"]],
    "d-r550": [["方式", "SPD-SL"], ["ボディ", "樹脂"], ["向き", "入門・丈夫"]],
    "d-r7000": [["方式", "SPD-SL"], ["ボディ", "カーボン複合"], ["グレード", "105"]],
    "d-r8000": [["方式", "SPD-SL"], ["ボディ", "カーボン"], ["グレード", "ULTEGRA"]],
    "d-m8100": [["方式", "SPD(両面)"], ["クリート", "SM-SH51(金属・小さい)"], ["靴", "歩けるMTB/通勤用"], ["ペア", "約342g"]],
    "d-me700": [["方式", "片面SPD・片面フラット"], ["向き", "通勤(ふつうの靴でも乗れる)"]],
    "g-fc5700": [["グレード", "105(10速)"], ["軸", "ホローテックII(中空)"], ["BB", "SM-BBR60(新品で約2,500円)"], ["注意", "お店で合うか確認"]],
    "g-chain": [["対応", "10速"], ["グレード", "ULTEGRA相当"], ["交換目安", "3,000〜5,000km"]],
    "a-ti-qr": [["素材", "チタン"], ["前後", "約60g"], ["軽くなる", "約70g"]],
  };
  for (const it of ITEMS) if (SPECS[it.id]) it.spec = SPECS[it.id];

  // 製品写真(メーカーの製品ページの画像を、そのまま参照する。[画像, 載っているページ])
  const IMGS = {
    "w-racingzero": ["https://www.fulcrumwheels.com/FILES/prodotti/%202021_Racing_Zero_2WF_RB_3_4_rear_500x500.jpg", "https://www.fulcrumwheels.com/en/wheels/road-bike-wheels/racing-zero-2WF"],
    "t-agilest25": ["https://panaracer.com/wp/wp-content/uploads/2022/02/ag_st_top-1024x646.png", "https://panaracer.com/en/products/road_en/agilest-en/"],
    "t-agxero25": ["https://panaracer.com/wp/wp-content/uploads/2026/02/agxero_top-1024x646.png", "https://panaracer.com/products/road/agxero/agxero/"],
    "t-agxero28": ["https://panaracer.com/wp/wp-content/uploads/2026/02/agxero_top-1024x646.png", "https://panaracer.com/products/road/agxero/agxero/"],
    "t-duro28": ["https://panaracer.com/wp/wp-content/uploads/2022/02/ag_duro_top-1024x646.png", "https://panaracer.com/en/products/road_en/agilest-en/agilest-duro-en"],
    "t-gp5000-28": ["https://www.continental-tires.com/adobe/dynamicmedia/deliver/dm-aid--8c817406-8057-41af-8c3a-0d432fbf37fb/Continental_Grand-Prix-5000_ProductPicture_30.png?width=600", "https://www.continental-tires.com/products/b2c/bicycle/tires/grand-prix-5000/"],
    "u-purple": ["https://panaracer.com/wp/wp-content/uploads/2026/05/purplelite_45-1024x646.webp", "https://panaracer.com/en/products/tube_en/other_en/purple_lite"],
    "u-conti-tpu": ["https://www.continental-tires.com/adobe/dynamicmedia/deliver/dm-aid--09a41d10-18a5-4be5-ba20-181ebc1c87cb/Continental_BC_TPU-Tubes.png?width=600", "https://www.continental-tires.com/products/bicycle/tpu-tubes/"],
    "s-power-comp-old": ["https://resources.specialized.com/image/27116-180_SDDL_POWER-COMP_BLK-SQUARE?bg=ffffff&w=800&h=800&q=75", "https://www.specialized.com/us/en/power-comp/p/155836"],
    "s-power-expert-old": ["https://resources.specialized.com/image/27123-860_SDDL_POWER-EXPERT-MIRROR-SADDLE-BLK-143_HERO-SQUARE?bg=ffffff&w=800&h=800&q=75", "https://www.specialized.com/us/en/power-expert-with-mirror/p/1000148806"],
    "s-slr-boost": ["https://cdn11.bigcommerce.com/s-ubg9970srq/products/129/images/2083/041A620ICA011_SLR_Boost_Kit_Carbonio_Superflow_S_THREE_QUARTER_copia__46444.1793257478.386.513.jpg?c=1", "https://www.selleitalia.com/slr-boost-kit-carbonio-superflow/"],
  };
  // メーカーのサイトから取れないもの(Shimano・廃番など)は、楽天市場のショップの商品写真を参照する。
  // 出品が終わると写真が消えることがある(そのときは部位の絵に戻る)
  const R = (path, q) => ["https://tshop.r10s.jp/" + path + "?fitin=600:600", "https://search.rakuten.co.jp/search/mall/" + encodeURIComponent(q) + "/", "ショップの写真"];
  Object.assign(IMGS, {
    "w-zonda": R("vehicle/cabinet/campagnolo/imgrc0068664810.jpg", "ZONDA C17"),
    "p-ritchey-carbon": R("elephantcycles/cabinet/r/rtc0003-1.jpg", "RITCHEY WCS カーボン 1ボルト シートポスト"),
    "p-flexlogic": R("thepowerful/cabinet/ritchey/0796941417525.jpg", "RITCHEY FLEXLOGIC シートポスト"),
    "d-r550": R("realcreation/cabinet/f07/ra4524667226_10621.jpg", "PD-R550"),
    "d-r7000": R("grumpy/cabinet/gallery/shohin14/ec-2502041517_1.jpg", "PD-R7000"),
    "d-r8000": R("cyclick-2/cabinet/shimano2023/shimano-pd-r8000.jpg", "PD-R8000"),
    "d-me700": R("bike-king/cabinet/shimano2/smn-pdme700.jpg", "PD-ME700"),
    "g-chain": R("uemura-cycle-parts/cabinet/items/folder1/smn-0000001974y.jpg", "CN-HG95"),
    "a-ti-qr": R("auc-nijibashibic/cabinet/img7/titanqr-bk.jpg", "チタン クイックリリース ロード"),
    "w-9000c24": R("cycly/cabinet/0367/dw385q7_0.jpg", "WH-9000 C24"),
    "w-rs81": R("cycly/cabinet/0366/dw2jqa6_0.jpg", "WH-RS81 C24"),
    "w-racing3": R("verygood-store/cabinet/cpt81/cpt-2603230907_1.jpg", "フルクラム Racing 3"),
    "w-racing5": R("luggstore/cabinet/13721562/imgrc0187708231.jpg", "フルクラム Racing 5"),
    "d-m8100": R("worldcycle/cabinet/itiran73/shi-n-epdm8100.jpg", "PD-M8100"),
    "s-power-comp": R("wattmann/cabinet/item20261108/9307010007786-1.jpg", "SPECIALIZED POWER COMP サドル"),
    "s-power-expert": R("verygood-store/cabinet/cpt111/cps-2609264025_1.jpg", "SPECIALIZED POWER EXPERT サドル"),
    "g-fc5700": R("cycly/cabinet/0352/dw388r2_0.jpg", "FC-5700"),
  });
  for (const it of ITEMS) if (IMGS[it.id]) (it.img = IMGS[it.id][0]), (it.imgPage = IMGS[it.id][1]), (it.imgLabel = IMGS[it.id][2] || "メーカーの写真");

  // 値段は中古の相場で考える(中古がない消耗品だけ新品)。usedOk=false のときだけ新品
  function cost(item, usedOk = true) {
    return usedOk !== false && item.used ? Math.round((item.used[0] + item.used[1]) / 2 / 500) * 500 : item.price;
  }

  function yen(n) {
    return "¥" + Math.round(n).toLocaleString();
  }

  // 「中古 ¥17,500〜30,000 / 新品 ¥75,780」のような表示
  function priceText(item) {
    return item.used ? `中古 ${yen(item.used[0])}〜${item.used[1].toLocaleString()}` : `新品のみ ${yen(item.price)}`;
  }

  // バイクにつける(build.parts を書き換える)
  function apply(build, item) {
    const prev = build.parts[item.slot] || { name: "", g: 0 };
    if (item.kind === "swap") {
      // 前のパーツに足していた小物のうち、次のパーツにもそのまま使えるもの(carry: チタンQR)は、付けたままにする
      const keep = (prev.shopDeltas || []).map(byId).filter((d) => d && d.kind === "delta" && d.slot === item.slot && d.carry);
      build.parts[item.slot] = {
        name: item.name,
        g: item.g,
        attrs: Object.assign({}, prev.attrs || {}, item.attrs || {}),
        shop: { id: item.id, price: item.price, used: item.used },
        mounted: true,
      };
      for (const d of keep) apply(build, d);
    } else {
      const p = Object.assign({}, prev);
      const done = (p.shopDeltas || []).slice();
      if (done.includes(item.id)) return;
      done.push(item.id);
      p.shopDeltas = done;
      p.g = Math.max(0, (+p.g || 0) - item.deltaG);
      p.name = `${prev.name || ""}${prev.name ? " + " : ""}${item.short || item.name}`;
      p.mounted = true;
      build.parts[item.slot] = p;
    }
  }

  // 今のパーツより軽くなる重さ(g)。delta はそのまま
  function saving(build, item) {
    if (item.kind === "delta") return (build.parts[item.slot] && (build.parts[item.slot].shopDeltas || []).includes(item.id)) ? 0 : item.deltaG;
    const p = build.parts[item.slot];
    return Math.max(0, (p && p.mounted !== false ? +p.g || 0 : 0) - item.g);
  }

  // もう付いているか
  function installed(build, item) {
    const p = build.parts[item.slot];
    if (!p) return false;
    if (item.kind === "delta") return (p.shopDeltas || []).includes(item.id);
    return (p.shop && p.shop.id === item.id) || p.name === item.name;
  }

  return { ITEMS, byId, forSlot, cost, yen, priceText, apply, saving, installed };
})();

if (typeof module !== "undefined") module.exports = Catalog;
