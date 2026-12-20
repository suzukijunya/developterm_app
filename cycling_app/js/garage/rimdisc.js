// リムのまま? ディスクへ? の「相場と新製品」のデータ。ガレージの上の欄と、お金の計算(decide.js)の前提に使う。
// 週に1回、相場・新製品・部品の終わりを調べ直して、変わった所と checked(確かめた日)を書き換える。
// 値は調べた日の目安。出典は src に [名前, URL]。確かめられなかった所は「未確認」と書く。
// 画面の文字は少なく: big は10字くらいまで、text・rim・disc は1行(20字くらいまで)。くわしい説明・注意・日付の話は more に書く(「くわしく」の中に出る)。
const RimDisc = (() => {
  const checked = "2026-12-20";
  // リムの修理部品がなくなる目安。お店の話(2026年11月に「3年後」)を年と月にしたもの
  const eolAt = "2029-11";
  // 乗り換え先(9代目 TCR ADVANCED PRO DISC・中古)の値段の幅と、R3を売るときの想定(個人で売る)
  const discUsed = [250000, 350000];
  const r3Sell = 25000;

  // 画面のタイル。side: その事実がどちらに有利か("rim" / "disc" / "")
  const facts = [
    {
      label: "10速の部品(今のR3)",
      big: "2027年から減る",
      text: "リム用の新型は出ない",
      more: "ティアグラ4700(2×10速)は2027年はじめから順に生産終了。新しいティアグラR4000(2×11速)はディスク専用で、リム用はない。壊れたときに替える先の105 R7000(2×11速・リム用)は、2026年12月20日も国内のお店に出ている(レバー左右で2.5万円〜・お店で在庫はちがう)。シマノの生産終了の発表は見つからない",
      at: "2026年3月の発表",
      side: "disc",
      src: [
        ["road.cc", "https://road.cc/tech-news/shimano-launches-tiagra-r4000-series-groupset"],
        ["Escape Collective", "https://escapecollective.com/hands-on-shimano-tiagra-r4000-goes-11-speed-with-an-11-36t-cassette/"],
        ["価格.com(ST-R7000)", "https://kakaku.com/search_results/ST-R7000/"],
      ],
    },
    {
      label: "次のデュラエース",
      big: "13速を試作中",
      text: "新ホイールはディスク用だけ",
      more: "R9300 と見られる13速が、2026年8月のブエルタからレースで使われている。12月20日に調べた時点でも、正式発表は見つからない(出る時期は未確認。2027年という予想が多い)。9月からの新ホイール WH-R9370 はディスク用だけ",
      at: "2026年8〜12月",
      side: "disc",
      src: [
        ["Cyclingnews", "https://www.cyclingnews.com/cycling-tech-components/groupsets/new-dura-ace-spotted/"],
        ["Escape Collective", "https://escapecollective.com/in-the-wild-shimano-dura-ace-r9300-groupset-at-la-vuelta/"],
        ["TOUR", "https://www.tour-magazin.de/en/buying-advice/components/impellers/shimano-unveils-the-dura-ace-wh-r9370-wheelsets/"],
      ],
    },
    {
      label: "リム用ホイールの相場(中古)",
      big: "例: ゾンダ 2〜3.7万円",
      text: "相場の例。おすすめは表の C24",
      more: "これは「リム用の中古は安くて数が多い」ことを見せる相場の例で、おすすめのホイールではない(おすすめは、アセンブル表の NEW にある WH-9000-C24-CL。軽さで選んだもの)。ゾンダ C17 の前後(中古)。ヤフオクの落札は、2026年11月22日に2.35万円(17C・シマノ用)、12月1日にスポーク折れで1.98万円、2025年7月は2〜2.5万円。メルカリなどでは3.4万〜3.7万円で売れた例が多い(いつの取引かは未確認)。2026年11月に5.2万円で売れた前後もあるが、リム用かは未確認",
      at: "2025年7月〜2026年12月",
      side: "rim",
      src: [
        ["オークファン(2026年)", "https://aucfan.com/search1/q-~a5aba5f3a5d1a5cba5e7a1bca5ed205a4f4e4441/s-ya/"],
        ["オークファン(2025年)", "https://aucfan.com/search1/q-~5a4f4e444120a5dba5a4a1bca5eb/s-ya/t-202507"],
        ["メルカリ", "https://jp.mercari.com/search?keyword=Zonda+c17"],
        ["ヤフオク", "https://auctions.yahoo.co.jp/closedsearch/closedsearch/zonda%20c17/0/"],
      ],
    },
    {
      label: "ディスクロード(中古)",
      big: "25〜35万円",
      text: "9代目 TCR PRO DISC の想定",
      more: "9代目 TCR ADVANCED PRO DISC(2021〜2024年)の想定。ヤフオクの落札相場のページでは、2022〜2023年のアルテグラ Di2 の完成車が25.3万〜33万円ほど(2026年12月20日の検索で確認。取引の日は未確認)。国内のお店の出品は、2022〜2023年の PRO 1 DISC で27万〜37万円ほど(出品の値段。12月6日に確認)。10代目のTCRが出て、型落ちが中古に増える",
      at: "落札・出品とも2026年12月に確認",
      side: "",
      src: [
        ["ヤフオク(落札)", "https://auctions.yahoo.co.jp/closedsearch/closedsearch/giant%20tcr%20advanced%20pro/2084059726"],
        ["バイチャリ", "https://buychari.com/products/rc_itbrxi37mpgi_l8jo"],
        ["Yahoo!ショッピング", "https://shopping.yahoo.co.jp/search/Giant+TCR+advanced+1/0/"],
        ["Cyclingnews", "https://www.cyclingnews.com/news/if-it-isnt-broke-giants-new-tcr-gets-marginal-improvement-as-new-wheels-tyres-and-handlebars-launched-too"],
      ],
    },
    {
      label: "R3を売る",
      big: "3千〜3万円",
      text: "計算は2.5万円(個人で売る)",
      more: "買取店の最高査定は3千〜1.1万円、ヤフオクの出品は3千〜3万円(出品の値段)。計算は個人で売る想定の2.5万円。R3 は2026年6月に第6世代(2027年モデル・新品7.92万円)に変わった",
      at: "2026年12月に確認",
      side: "",
      src: [
        ["ウリドキ", "https://uridoki.net/pix/items/a20a838d-e893-4fad-a2f2-5e36a1920183"],
        ["オークファン", "https://aucfan.com/search1/q-Giant.20escape/s-ya"],
        ["ジャイアント", "https://www.giant-bicycles.com/jp/news/escape-r3-r-disc/30718"],
      ],
    },
  ];

  // 数字にしにくい論点。重さ・走りの点・お金は、ガレージの今の構成から毎回計算する
  // win: どちらに有利か("rim" / "disc" / "" は引き分け)。more: 「くわしく」に出す説明。money: true ならお金の行との関係を「くわしく」に足す
  // 2026-12-03: 「新しい部品が出続ける」はそれだけでは得ではないので、壊れたとき・消耗品・新しいパーツに分けた
  const points = [
    {
      label: "壊れたときの部品",
      rim: "新品がほぼない",
      disc: "新品が買える",
      more: "今の105(5700)のレバー・変速機は新品がほぼない。壊れたら中古か、11速の105 R7000(リム用)にまとめて替える(数万円)。R7000 のリム用レバーは、2026年12月も国内のお店に出ている(左右で2.5万円〜)",
      win: "disc",
      money: true,
    },
    { label: "消耗品", rim: "当分は買える", disc: "買える", win: "", more: "10速のチェーン・スプロケット、ミニVのシューは、当分ふつうに買える(見込み)。ディスクのパッド・ローターもふつうに買える" },
    {
      label: "新しいパーツ",
      rim: "中古が安くて多い",
      disc: "新製品が多い(高め)",
      win: "",
      more: "リムは新製品がほとんど出ないが、中古が安くて多い(ゾンダ C17 の前後で2〜3.7万円など)。ディスクは新製品が中心で選べる物が多いが、値段は高め。新しいパーツが出ること自体は得ではない。替えたくなったときに新品から選べる、というだけ。今の構成で満足なら差はない",
    },
    { label: "雨のブレーキ", rim: "濡れると弱い", disc: "雨でも効く", win: "disc", more: "リムはミニV(濡れると効きが落ちる)。ディスクは油圧(雨でも効く)" },
    { label: "今のパーツ", rim: "そのまま使える", disc: "ほぼ使えない", win: "rim", more: "リムなら NEW のパーツ(C24・105クランクなど)をそのまま使える。ディスクへ持っていけるのはサドル・ペダル・ライトなど。ほかはTCRに付いてくる物を使う(組み立て表の「ディスク×」)" },
    { label: "整備", rim: "自分で安くできる", disc: "油の交換はお店", win: "rim", more: "ディスクは油の入れ替えなどをお店に頼むので、少し高い" },
  ];

  // "2029-11" → 2029.83(年の小数)
  const ym = (s) => {
    const m = /^(\d{4})-(\d{1,2})$/.exec(String(s || ""));
    return m ? +m[1] + (+m[2] - 1) / 12 : null;
  };
  const nowY = (d = new Date()) => d.getFullYear() + d.getMonth() / 12 + (d.getDate() - 1) / 365;
  // 今から、その年月まで(年)。過ぎていたら0
  const yearsUntil = (s, d) => {
    const y = ym(s);
    return y == null ? null : Math.max(0, y - nowY(d));
  };
  // 確かめた日から何日たったか
  const ageDays = (d = new Date()) => Math.max(0, Math.floor((d - new Date(checked + "T00:00:00+09:00")) / 86400000));
  const ymText = (s) => {
    const m = /^(\d{4})-(\d{1,2})$/.exec(String(s || ""));
    return m ? `${m[1]}年${+m[2]}月` : String(s || "");
  };

  return { checked, eolAt, discUsed, r3Sell, facts, points, ym, yearsUntil, ageDays, ymText };
})();

if (typeof module !== "undefined") module.exports = RimDisc;
