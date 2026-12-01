// 実在の店・銀行・ガソリンスタンドの看板を、自前の絵(キャンバスの図形と文字)で描く。
// 公式の画像ファイルは使わない・読み込まない(色・形・名前を手がかりに、このコードが描いた看板)。
// 地図(OpenStreetMap)の点の名前から、どのチェーンかを見分ける。知らない店は、地図の名前をそのまま、色をおさえた看板に書く。
//   Brands.find(kind, name) → { id, label, branch, spec }
//   Brands.paint(type, kind, name, W, H) → 描いたキャンバス。type: "fascia"(店の上の帯) / "pole"(立て看板) / "board"(壁の大きな看板)
const Brands = (() => {
  const JP = "'Hiragino Sans','Hiragino Kaku Gothic ProN','Noto Sans JP','Yu Gothic','Meiryo',sans-serif";
  const EN = "'Helvetica Neue','Arial','Hiragino Sans','Noto Sans JP',sans-serif";
  // 全角の英数字・空白をそろえる
  const norm = (s) => {
    let t = String(s == null ? "" : s);
    try {
      t = t.normalize("NFKC");
    } catch (e) {}
    return t.replace(/\s+/g, " ").trim();
  };

  // ---------- 絵の部品(マーク)。どれも (c, 中心x, 中心y, 大きさs) で、s の四角の中に描く ----------
  const poly = (c, pts, fill) => {
    c.beginPath();
    pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
    c.closePath();
    c.fillStyle = fill;
    c.fill();
  };
  const rrect = (c, x, y, w, h, r) => {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  };
  const MARK = {
    // 数字の7(上の横棒がオレンジ、ななめの棒が赤)に、緑の「ELEVEn」の帯
    seven(c, x, y, s) {
      c.save();
      c.translate(x, y);
      c.scale(s, s);
      rrect(c, -0.5, -0.5, 1, 1, 0.07);
      c.fillStyle = "#ffffff";
      c.fill();
      c.lineWidth = 0.035;
      c.strokeStyle = "#00864b";
      rrect(c, -0.47, -0.47, 0.94, 0.94, 0.06);
      c.stroke();
      poly(c, [[-0.31, -0.37], [0.33, -0.37], [0.27, -0.2], [-0.31, -0.2]], "#f58220");
      poly(c, [[0.03, -0.2], [0.27, -0.2], [0.03, 0.39], [-0.2, 0.39]], "#e8262a");
      c.fillStyle = "#ffffff";
      c.fillRect(-0.42, -0.1, 0.84, 0.25);
      c.fillStyle = "#00864b";
      c.font = `900 0.215px ${EN}`;
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText("ELEVEn", 0, 0.035, 0.8);
      c.restore();
    },
    // 牛乳缶(青い地に白)
    milk(c, x, y, s, col = "#ffffff") {
      c.save();
      c.translate(x, y);
      c.scale(s, s);
      c.fillStyle = col;
      c.beginPath();
      c.moveTo(-0.2, 0.4);
      c.lineTo(-0.2, -0.02);
      c.quadraticCurveTo(-0.2, -0.16, -0.1, -0.22);
      c.lineTo(-0.1, -0.3);
      c.lineTo(0.1, -0.3);
      c.lineTo(0.1, -0.22);
      c.quadraticCurveTo(0.2, -0.16, 0.2, -0.02);
      c.lineTo(0.2, 0.4);
      c.closePath();
      c.fill();
      c.fillRect(-0.14, -0.4, 0.28, 0.07); // ふた
      c.lineWidth = 0.035;
      c.strokeStyle = col;
      for (const k of [-1, 1]) {
        c.beginPath();
        c.arc(k * 0.2, -0.02, 0.075, k > 0 ? -1.3 : Math.PI - 1.3, k > 0 ? 1.3 : Math.PI + 1.3); // 取っ手
        c.stroke();
      }
      c.restore();
    },
    // 家の形(黄)
    house(c, x, y, s) {
      c.save();
      c.translate(x, y);
      c.scale(s, s);
      poly(c, [[-0.42, 0.4], [-0.42, -0.08], [0, -0.44], [0.42, -0.08], [0.42, 0.4]], "#ffd900");
      c.fillStyle = "#1b3f95";
      c.fillRect(-0.12, 0.08, 0.24, 0.32);
      c.fillRect(-0.3, -0.02, 0.14, 0.14);
      c.fillRect(0.16, -0.02, 0.14, 0.14);
      c.restore();
    },
    // 太陽(赤い丸と、まわりの光)
    sun(c, x, y, s) {
      c.save();
      c.translate(x, y);
      c.scale(s, s);
      c.fillStyle = "#ffd200";
      for (let k = 0; k < 12; k++) {
        c.save();
        c.rotate((k / 12) * Math.PI * 2);
        poly(c, [[-0.06, -0.3], [0, -0.48], [0.06, -0.3]], "#f6a800");
        c.restore();
      }
      c.beginPath();
      c.arc(0, 0, 0.27, 0, Math.PI * 2);
      c.fillStyle = "#e60012";
      c.fill();
      c.restore();
    },
    // 鳥(白。オレンジの丸の中)
    bird(c, x, y, s) {
      c.save();
      c.translate(x, y);
      c.scale(s, s);
      c.beginPath();
      c.arc(0, 0, 0.46, 0, Math.PI * 2);
      c.fillStyle = "#ffffff";
      c.fill();
      c.fillStyle = "#f08300";
      c.beginPath();
      c.moveTo(-0.34, 0.1);
      c.quadraticCurveTo(-0.1, -0.02, 0.02, -0.3);
      c.quadraticCurveTo(0.08, -0.05, 0.36, -0.14);
      c.quadraticCurveTo(0.16, 0.06, 0.1, 0.3);
      c.quadraticCurveTo(-0.04, 0.1, -0.34, 0.1);
      c.fill();
      c.restore();
    },
    // 玉(オレンジ〜赤)に、白いうずまき
    orb(c, x, y, s) {
      c.save();
      c.translate(x, y);
      c.scale(s, s);
      const g = c.createRadialGradient(-0.14, -0.16, 0.03, 0, 0, 0.46);
      g.addColorStop(0, "#ffc94a");
      g.addColorStop(0.55, "#f5821f");
      g.addColorStop(1, "#e2231a");
      c.beginPath();
      c.arc(0, 0, 0.45, 0, Math.PI * 2);
      c.fillStyle = g;
      c.fill();
      c.strokeStyle = "#ffffff";
      c.lineCap = "round";
      for (const [r, a0, a1, lw] of [[0.3, 2.5, 5.3, 0.06], [0.17, 5.6, 8.5, 0.05]]) {
        c.lineWidth = lw;
        c.beginPath();
        c.arc(0.02, 0.02, r, a0, a1);
        c.stroke();
      }
      c.restore();
    },
    // 赤い丸に、白い弧(横顔のような形)
    apollo(c, x, y, s) {
      c.save();
      c.translate(x, y);
      c.scale(s, s);
      c.beginPath();
      c.arc(0, 0, 0.45, 0, Math.PI * 2);
      c.fillStyle = "#e60012";
      c.fill();
      c.strokeStyle = "#ffffff";
      c.lineCap = "round";
      c.lineWidth = 0.09;
      c.beginPath();
      c.arc(0.02, 0.0, 0.22, 0.6, 5.2);
      c.stroke();
      c.lineWidth = 0.07;
      c.beginPath();
      c.moveTo(0.14, -0.2);
      c.lineTo(0.26, -0.34);
      c.stroke();
      c.restore();
    },
    // 3色(青・緑・赤)の曲がった帯
    swoosh(c, x, y, s) {
      c.save();
      c.translate(x, y);
      c.scale(s, s);
      c.lineCap = "round";
      [["#0057a8", 0.4], ["#00a650", 0.28], ["#e60012", 0.16]].forEach(([col, r], i) => {
        c.strokeStyle = col;
        c.lineWidth = 0.1;
        c.beginPath();
        c.arc(-0.05 + i * 0.05, 0.12, r, Math.PI * 1.05, Math.PI * 1.95);
        c.stroke();
      });
      c.restore();
    },
    // 赤い丸に、ずらした白い輪
    disc(c, x, y, s, col = "#e60000") {
      c.save();
      c.translate(x, y);
      c.scale(s, s);
      c.beginPath();
      c.arc(0, 0, 0.44, 0, Math.PI * 2);
      c.fillStyle = col;
      c.fill();
      c.strokeStyle = "#ffffff";
      c.lineWidth = 0.07;
      c.beginPath();
      c.arc(0.1, 0.08, 0.2, 0, Math.PI * 2);
      c.stroke();
      c.restore();
    },
    // 右上がりの、黄緑の帯
    rise(c, x, y, s) {
      c.save();
      c.translate(x, y);
      c.scale(s, s);
      c.fillStyle = "#c4d700";
      c.beginPath();
      c.moveTo(-0.42, 0.34);
      c.quadraticCurveTo(0.0, 0.2, 0.42, -0.4);
      c.lineTo(0.42, -0.12);
      c.quadraticCurveTo(0.08, 0.3, -0.42, 0.42);
      c.closePath();
      c.fill();
      c.restore();
    },
    // 赤い弧
    arc(c, x, y, s) {
      c.save();
      c.translate(x, y);
      c.scale(s, s);
      c.strokeStyle = "#e60012";
      c.lineWidth = 0.1;
      c.lineCap = "round";
      c.beginPath();
      c.arc(0, 1.0, 1.05, Math.PI * 1.36, Math.PI * 1.64);
      c.stroke();
      c.restore();
    },
    // 〒(郵便の記号)。白い丸の中に赤
    post(c, x, y, s, fg = "#d7000f", bg = "#ffffff") {
      c.save();
      c.translate(x, y);
      c.scale(s, s);
      if (bg) {
        c.beginPath();
        c.arc(0, 0, 0.46, 0, Math.PI * 2);
        c.fillStyle = bg;
        c.fill();
      }
      c.fillStyle = fg;
      c.fillRect(-0.26, -0.27, 0.52, 0.09);
      c.fillRect(-0.26, -0.09, 0.52, 0.09);
      c.fillRect(-0.05, -0.09, 0.1, 0.4);
      c.restore();
    },
    // 四つ葉(緑)
    clover(c, x, y, s) {
      c.save();
      c.translate(x, y);
      c.scale(s, s);
      c.fillStyle = "#3aaa35";
      for (let k = 0; k < 4; k++) {
        c.save();
        c.rotate((k / 4) * Math.PI * 2 + Math.PI / 4);
        c.beginPath();
        c.moveTo(0, 0);
        c.bezierCurveTo(-0.3, -0.1, -0.24, -0.46, 0, -0.3);
        c.bezierCurveTo(0.24, -0.46, 0.3, -0.1, 0, 0);
        c.fill();
        c.restore();
      }
      c.restore();
    },
    // 緑の輪に、オレンジの丸
    ring(c, x, y, s) {
      c.save();
      c.translate(x, y);
      c.scale(s, s);
      c.strokeStyle = "#00a040";
      c.lineWidth = 0.1;
      c.beginPath();
      c.arc(0, 0, 0.36, 0, Math.PI * 2);
      c.stroke();
      c.fillStyle = "#f39800";
      c.beginPath();
      c.arc(0, 0, 0.16, 0, Math.PI * 2);
      c.fill();
      c.restore();
    },
    // 星
    star(c, x, y, s, col = "#ffd200") {
      c.save();
      c.translate(x, y);
      c.scale(s, s);
      c.beginPath();
      for (let k = 0; k < 10; k++) {
        const r = k % 2 ? 0.19 : 0.45, a = (k / 10) * Math.PI * 2 - Math.PI / 2;
        c.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      c.closePath();
      c.fillStyle = col;
      c.fill();
      c.restore();
    },
  };

  // ---------- どのチェーンか(種類ごとの表) ----------
  // bg 地の色 / st 帯 [[上, 下, 色], …](高さに対する割合) / fg 文字の色 / label 看板に書く名前(無ければ地図の名前) /
  // font 文字("en" = 英字の太字, 既定は日本語の太字) / it ななめ / mark マーク / plate 文字の下に敷く色(帯をそこで切る)
  const T = {
    conv: [
      { id: "seven", re: /セブン[-‐ーｰ−–—・ ]?イレブン|7[-‐ ]?eleven|seven[- ]?eleven|^セブン$/i, label: "セブン-イレブン", bg: "#ffffff", st: [[0.13, 0.31, "#f58220"], [0.38, 0.62, "#00864b"], [0.69, 0.87, "#e8262a"]], fg: "#d8261c", mark: "seven", plate: "#ffffff", sub: "#3a3a3a" },
      { id: "family", re: /ファミリーマート|family ?mart|^ファミマ/i, label: "FamilyMart", font: "en", bg: "#ffffff", st: [[0.1, 0.46, "#00a33e"], [0.54, 0.9, "#0090d4"]], fg: "#0079c2", plate: "#ffffff", sub: "#3a3a3a" },
      { id: "lawson100", re: /ローソン ?ストア ?100|lawson ?store ?100|ストア100/i, label: "LAWSON STORE 100", font: "en", bg: "#00954a", st: [[0.08, 0.13, "#ffffff"], [0.87, 0.92, "#ffffff"]], fg: "#ffffff", mark: "milk", sub: "#ffffff" },
      { id: "lawsonN", re: /ナチュラル ?ローソン|natural ?lawson/i, label: "NATURAL LAWSON", font: "en", bg: "#8c1d40", st: [[0.08, 0.12, "#e8d9b0"], [0.88, 0.92, "#e8d9b0"]], fg: "#ffffff", mark: "milk", sub: "#f4e9d0" },
      { id: "lawson", re: /ローソン|lawson/i, label: "LAWSON", font: "en", bg: "#0068b7", st: [[0.08, 0.13, "#ffffff"], [0.87, 0.92, "#ffffff"]], fg: "#ffffff", mark: "milk", sub: "#ffffff" },
      { id: "ministop", re: /ミニストップ|mini ?stop/i, label: "MINISTOP", font: "en", bg: "#1b3f95", st: [[0.06, 0.2, "#ffd900"]], fg: "#ffffff", mark: "house", sub: "#ffffff" },
      { id: "daily", re: /デイリーヤマザキ|ヤマザキデイリー|ニューヤマザキ|daily ?yamazaki|ヤマザキショップ|Yショップ/i, label: "デイリーヤマザキ", bg: "#ffffff", st: [[0.08, 0.42, "#ffd200"], [0.58, 0.92, "#e60012"]], fg: "#e60012", mark: "sun", plate: "#ffffff", sub: "#3a3a3a" },
      { id: "newdays", re: /new ?days|ニューデイズ/i, label: "NewDays", font: "en", bg: "#00843d", st: [[0.84, 0.92, "#b5d100"]], fg: "#ffffff", sub: "#ffffff" },
      { id: "seico", re: /セイコーマート|seicomart|セコマ/i, label: "Seicomart", font: "en", it: true, bg: "#f08300", st: [[0.86, 0.92, "#ffffff"]], fg: "#ffffff", mark: "bird", sub: "#ffffff" },
    ],
    super: [
      { id: "mybasket", re: /まいばすけっと|my ?basket/i, label: "まいばすけっと", bg: "#e4007f", st: [[0.86, 0.93, "#ffffff"]], fg: "#ffffff" },
      { id: "ok", re: /オーケー|^OK(ストア|スト)?|OKストアー?/i, label: "オーケー", bg: "#ffffff", st: [[0.06, 0.16, "#e60012"], [0.84, 0.94, "#e60012"]], fg: "#e60012" },
      { id: "summit", re: /サミット|summit/i, label: "サミット", bg: "#ffffff", st: [[0.84, 0.94, "#e8380d"]], fg: "#00913a" },
      { id: "maruetsu", re: /マルエツ|maruetsu/i, bg: "#ffffff", st: [[0.84, 0.94, "#00913a"]], fg: "#e60012" },
      { id: "life", re: /^ライフ|^LIFE\b/i, label: "ライフ", bg: "#ffffff", st: [[0.84, 0.94, "#3aaa35"]], fg: "#e8380d", mark: "clover" },
      { id: "seiyu", re: /西友|seiyu/i, bg: "#ffffff", st: [[0.84, 0.94, "#e60012"]], fg: "#e60012" },
      { id: "aeon", re: /イオン|aeon|マックスバリュ|ダイエー|アコレ/i, bg: "#ffffff", st: [[0.84, 0.94, "#b60081"]], fg: "#b60081" },
      { id: "yokado", re: /イトーヨーカドー|ヨーカドー|ヨークマート|ヨークフーズ|ito ?yokado/i, bg: "#ffffff", st: [[0.84, 0.89, "#e60012"], [0.89, 0.94, "#003f98"]], fg: "#003f98" },
      { id: "seijo", re: /成城石井/, bg: "#7b1e3a", st: [[0.86, 0.91, "#d9c08a"]], fg: "#ffffff" },
      { id: "gyomu", re: /業務スーパー/, bg: "#00913a", st: [[0.84, 0.94, "#ffe100"]], fg: "#ffffff" },
      { id: "peacock", re: /ピーコック/, bg: "#ffffff", st: [[0.84, 0.94, "#00843d"]], fg: "#00843d" },
      { id: "tokyu", re: /東急ストア|tokyu ?store/i, bg: "#ffffff", st: [[0.84, 0.94, "#e60012"]], fg: "#e60012" },
      { id: "tobu", re: /東武ストア/, bg: "#ffffff", st: [[0.84, 0.94, "#e60012"]], fg: "#0f4fa8" },
      { id: "keio", re: /京王ストア|キッチンコート/, bg: "#ffffff", st: [[0.84, 0.94, "#c8006b"]], fg: "#00377b" },
      { id: "odakyu", re: /小田急OX|odakyu ?ox/i, bg: "#ffffff", st: [[0.84, 0.94, "#2a7fd0"]], fg: "#1c4fa0" },
      { id: "queens", re: /クイーンズ伊勢丹|紀ノ国屋/, bg: "#12462f", st: [[0.86, 0.91, "#d9c08a"]], fg: "#ffffff" },
      { id: "hanamasa", re: /ハナマサ/, bg: "#ffe100", st: [[0.84, 0.94, "#e60012"]], fg: "#e60012" },
      { id: "biga", re: /ビッグ[・ ]?エー|big[- ]?a\b/i, bg: "#e60012", st: [[0.84, 0.94, "#ffe100"]], fg: "#ffe100" },
      { id: "donki", re: /ドン[・.]?キホーテ|ピカソ/, bg: "#ffe100", st: [[0.84, 0.94, "#e60012"]], fg: "#111111" },
    ],
    gas: [
      { id: "eneos", re: /eneos|エネオス|enejet|エネジェット/i, label: "ENEOS", font: "en", bg: "#ffffff", st: [[0.82, 0.94, "#f5821f"]], fg: "#e2231a", mark: "orb" },
      { id: "idemitsu", re: /出光|idemitsu|apollo ?station|アポロステーション|シェル|shell/i, label: "apollostation", font: "en", bg: "#ffffff", st: [[0.82, 0.94, "#e60012"]], fg: "#3c3c3c", mark: "apollo" },
      { id: "cosmo", re: /コスモ石油|^コスモ( |$)|cosmo/i, label: "COSMO", font: "en", it: true, bg: "#ffffff", st: [[0.82, 0.94, "#0057a8"]], fg: "#0057a8", mark: "swoosh" },
      { id: "kygnus", re: /キグナス|kygnus/i, label: "KYGNUS", font: "en", bg: "#ffffff", st: [[0.82, 0.94, "#0068b7"]], fg: "#0068b7" },
      { id: "solato", re: /solato|太陽石油/i, label: "SOLATO", font: "en", bg: "#ffffff", st: [[0.82, 0.94, "#f39800"]], fg: "#e8380d", mark: "sun" },
      { id: "jass", re: /JA[- ]?SS|ホクレン|農協/i, bg: "#ffffff", st: [[0.82, 0.94, "#00913a"]], fg: "#00913a" },
    ],
    bank: [
      { id: "mutb", re: /三菱(UFJ)?信託/i, label: "三菱UFJ信託銀行", bg: "#ffffff", st: [[0.86, 0.94, "#e60000"]], fg: "#3a3a3a", mark: "disc" },
      { id: "mufg", re: /三菱.{0,4}(銀行|UFJ)|MUFG|東京三菱/i, label: "三菱UFJ銀行", bg: "#ffffff", st: [[0.86, 0.94, "#e60000"]], fg: "#3a3a3a", mark: "disc" },
      { id: "smbc", re: /三井住友銀行|SMBC(?!信託)/i, label: "三井住友銀行", bg: "#004831", st: [[0.88, 0.94, "#c4d700"]], fg: "#ffffff", mark: "rise" },
      { id: "mizuho", re: /みずほ|瑞穗|瑞穂|mizuho/i, label: "みずほ銀行", bg: "#0f2a8c", st: [], fg: "#ffffff", mark: "arc", markAfter: true },
      { id: "resona", re: /りそな|resona/i, bg: "#ffffff", st: [[0.86, 0.94, "#f39800"]], fg: "#00913a", mark: "ring" },
      { id: "yucho", re: /ゆうちょ|郵便貯金|JP ?bank/i, label: "ゆうちょ銀行", bg: "#ffffff", st: [[0.84, 0.94, "#008c45"]], fg: "#008c45", mark: "postG" },
      { id: "sevenb", re: /セブン銀行|seven ?bank|セブンバンク/i, label: "セブン銀行", bg: "#ffffff", st: [[0.72, 0.79, "#f58220"], [0.8, 0.87, "#00864b"], [0.88, 0.95, "#e8262a"]], fg: "#3a3a3a" },
      { id: "lawsonb", re: /ローソン銀行/, label: "ローソン銀行", bg: "#0068b7", st: [[0.87, 0.92, "#ffffff"]], fg: "#ffffff", mark: "milk" },
      { id: "aeonb", re: /イオン銀行/, label: "イオン銀行", bg: "#ffffff", st: [[0.86, 0.94, "#b60081"]], fg: "#b60081" },
      { id: "kiraboshi", re: /きらぼし/, bg: "#ffffff", st: [[0.86, 0.94, "#0a4ea2"]], fg: "#0a4ea2", mark: "starB" },
      { id: "tstar", re: /東京スター/, bg: "#10225a", st: [], fg: "#ffffff", mark: "star" },
      { id: "shinkin", re: /信用金庫|信金|信用組合/, bg: "#1b3f8b", st: [[0.86, 0.92, "#d8c070"]], fg: "#ffffff" },
      { id: "trust", re: /信託銀行/, bg: "#ffffff", st: [[0.86, 0.94, "#1f5f9e"]], fg: "#1f3f6e" },
    ],
    post: [{ id: "post", re: /./, bg: "#d7000f", st: [[0.86, 0.92, "#ffffff"]], fg: "#ffffff", mark: "post" }],
  };
  MARK.postG = (c, x, y, s) => MARK.post(c, x, y, s, "#008c45", null);
  MARK.starB = (c, x, y, s) => MARK.star(c, x, y, s, "#0a4ea2");
  // 知らない店: 色をおさえた看板に、地図の名前
  const NEUTRAL = {
    conv: { bg: "#f4f1ea", st: [[0.84, 0.93, "#6a4a30"]], fg: "#2b2b2b" },
    super: { bg: "#fbfaf6", st: [[0.84, 0.94, "#c8362c"]], fg: "#b02a22" },
    gas: { bg: "#ffffff", st: [[0.82, 0.94, "#1c8c8a"]], fg: "#17706e" },
    bank: { bg: "#1f5f9e", st: [[0.86, 0.92, "#d8c070"]], fg: "#ffffff" },
    post: T.post[0],
  };
  const GENERIC = { conv: "コンビニ", super: "スーパーマーケット", gas: "ガソリンスタンド", bank: "銀行", post: "郵便局" };

  // 名前から、チェーンと支店名を取り出す
  const memo = new Map();
  function find(kind, name) {
    const key = kind + "|" + name;
    if (memo.has(key)) return memo.get(key);
    const parts = norm(name).split(/[;;]/).map((s) => s.trim()).filter(Boolean);
    let full = parts.join(" "), spec = null, m = null, pi = 0;
    // 郵便局と銀行が1つの点に入っていることがある(「荻窪郵便局;ゆうちょ銀行」)。その種類の名前のほうを使う
    if (kind === "post") {
      const p = parts.find((s) => /郵便局/.test(s));
      if (p) full = p;
    }
    for (const s of T[kind] || []) {
      for (let i = 0; i < parts.length && !m; i++) if ((m = s.re.exec(parts[i]))) pi = i;
      if (m) {
        spec = s;
        break;
      }
    }
    let label, branch = "";
    if (spec && spec.label) {
      label = spec.label;
      // 支店名: チェーンの名前の後ろ(「セブン-イレブン 渋谷神南1丁目店」→「渋谷神南1丁目店」)か、; で分けた残り
      const rest = (parts[pi].slice(0, m.index) + " " + parts[pi].slice(m.index + m[0].length)).replace(/^[\s・\-–—:]+|[\s・\-–—:]+$/g, "").trim();
      const other = parts.filter((_, i) => i !== pi).find((s) => /(店|支店|出張所|営業部|SS|ステーション)$/.test(s));
      branch = /(店|支店|出張所|営業部|本店|SS|ステーション|前|口)$/.test(rest) && rest.length <= 16 ? rest : other || "";
      if (/駐車場|駐輪場|ATM/i.test(branch)) branch = "";
    } else {
      // 名前そのまま。最後の「○○店」「○○支店」は小さく書く
      const mm = /^(.+?)[ ]+(\S*(店|支店|出張所|SS))$/.exec(kind === "post" ? full : parts[0] || "");
      if (mm && kind !== "post") (label = mm[1]), (branch = mm[2]);
      else label = (kind === "post" ? full : parts[0]) || GENERIC[kind] || "";
    }
    if (!spec) spec = NEUTRAL[kind] || NEUTRAL.conv;
    const out = { id: spec.id || "other", label: String(label).slice(0, 24), branch: String(branch).slice(0, 18), spec };
    if (memo.size > 400) memo.clear();
    memo.set(key, out);
    return out;
  }

  // 文字を、幅 maxW に入る大きさで書く(入らなければ小さくし、それでも入らなければ横に詰める)。書いた幅を返す
  function fitFont(c, text, maxW, size, mk) {
    let s = size;
    c.font = mk(s);
    let w = c.measureText(text).width;
    if (w > maxW) {
      s = Math.max(size * 0.62, (size * maxW) / w);
      c.font = mk(s);
      w = c.measureText(text).width;
    }
    return { size: s, w: Math.min(w, maxW) };
  }
  const fontOf = (sp) => (px) => `${sp.it ? "italic " : ""}900 ${Math.round(px)}px ${sp.font === "en" ? EN : JP}`;

  // 店の上の帯(横長)。W×H は絵の大きさ(見た目どおりの比)。左端の数点は、帯の横や上下の面に使う地の色
  function fascia(c, W, H, info) {
    const sp = info.spec;
    c.fillStyle = sp.bg;
    c.fillRect(0, 0, W, H);
    for (const [a, b, col] of sp.st || []) (c.fillStyle = col), c.fillRect(0, a * H, W, (b - a) * H);
    const mk = fontOf(sp), ms = sp.mark ? H * 0.86 : 0, gap = sp.mark ? H * 0.16 : 0;
    const big = sp.font === "en" ? H * 0.66 : H * 0.6;
    const f = fitFont(c, info.label, W * 0.5 - ms - gap, big, mk);
    const tot = ms + gap + f.w, x0 = W / 2 - tot / 2, cy = sp.st && sp.st.length && !sp.plate && sp.st[0][0] > 0.6 ? H * 0.43 : H * 0.5;
    if (sp.plate) {
      c.fillStyle = sp.plate;
      c.fillRect(x0 - H * 0.22, 0, tot + H * 0.44, H);
    }
    const mx = sp.markAfter ? x0 + f.w + gap + ms / 2 : x0 + ms / 2, tx = sp.markAfter ? x0 : x0 + ms + gap;
    if (sp.mark && MARK[sp.mark]) MARK[sp.mark](c, mx, sp.plate ? H * 0.5 : cy, ms);
    c.font = mk(f.size);
    c.fillStyle = sp.fg;
    c.textAlign = "left";
    c.textBaseline = "middle";
    c.fillText(info.label, tx, cy + f.size * 0.04, f.w);
    // 支店名(右の端に小さく)
    if (info.branch) {
      const bs = H * 0.3;
      c.font = `700 ${Math.round(bs)}px ${JP}`;
      const bw = Math.min(c.measureText(info.branch).width, W * 0.2), bx = W - H * 0.5 - bw;
      if (sp.plate) (c.fillStyle = sp.plate), c.fillRect(bx - H * 0.15, 0, bw + H * 0.3, H);
      c.fillStyle = sp.sub || sp.fg;
      c.fillText(info.branch, bx, cy, bw);
    }
    c.fillStyle = sp.edge || (sp.plate && sp.st && sp.st.length ? sp.st[sp.st.length - 1][2] : sp.bg);
    c.fillRect(0, 0, Math.max(3, W * 0.004), H);
  }
  // 立て看板(四角)
  function pole(c, W, H, info, kind) {
    const sp = info.spec;
    c.fillStyle = sp.bg;
    c.fillRect(0, 0, W, H);
    const mk = fontOf(sp);
    c.textAlign = "center";
    c.textBaseline = "middle";
    if (info.id === "seven") {
      MARK.seven(c, W / 2, H / 2, W * 0.96);
    } else if (info.id === "family") {
      c.fillStyle = "#00a33e";
      c.fillRect(0, H * 0.08, W, H * 0.26);
      c.fillStyle = "#0090d4";
      c.fillRect(0, H * 0.66, W, H * 0.26);
      const f = fitFont(c, "FamilyMart", W * 0.9, H * 0.2, mk);
      c.font = mk(f.size);
      c.fillStyle = sp.fg;
      c.fillText("FamilyMart", W / 2, H * 0.5, W * 0.9);
    } else {
      for (const [a, b, col] of sp.st || []) (c.fillStyle = col), c.fillRect(0, a * H, W, (b - a) * H);
      // 長い名前は2行に(英字は最初の空白で、日本語は真ん中で分ける)
      const sp1 = info.label.indexOf(" "), half = Math.ceil(info.label.length / 2);
      const lines = info.label.length > 7 && sp1 > 0 ? [info.label.slice(0, sp1), info.label.slice(sp1 + 1)] : info.label.length > 6 && sp.font !== "en" ? [info.label.slice(0, half), info.label.slice(half)] : [info.label];
      const hasM = sp.mark && MARK[sp.mark], my = hasM ? H * 0.36 : 0, ty0 = hasM ? H * 0.72 : H * 0.48;
      if (hasM) MARK[sp.mark](c, W / 2, my, H * 0.5);
      const lh = Math.min(H * 0.22, (H * (hasM ? 0.34 : 0.6)) / lines.length);
      lines.forEach((ln, i) => {
        const f = fitFont(c, ln, W * 0.88, lh * 0.95, mk);
        c.font = mk(f.size);
        c.fillStyle = sp.fg;
        c.fillText(ln, W / 2, ty0 + (i - (lines.length - 1) / 2) * lh, W * 0.88);
      });
      if (kind === "super") {
        // 駐車場の案内(下に小さく)
        c.fillStyle = "#1f5f9e";
        c.fillRect(W * 0.36, H * 0.8, W * 0.28, H * 0.16);
        c.fillStyle = "#ffffff";
        c.font = `900 ${Math.round(H * 0.13)}px ${EN}`;
        c.fillText("P", W / 2, H * 0.885);
      }
    }
    c.fillStyle = sp.edge || sp.bg;
    c.fillRect(0, 0, Math.max(2, W * 0.012), H);
  }
  // 壁の大きな看板(スーパーなど): 名前を大きく、支店名を下に
  function board(c, W, H, info) {
    const sp = info.spec;
    c.fillStyle = sp.bg;
    c.fillRect(0, 0, W, H);
    for (const [a, b, col] of sp.st || []) (c.fillStyle = col), c.fillRect(0, a * H, W, (b - a) * H);
    const mk = fontOf(sp), ms = sp.mark ? H * 0.6 : 0, gap = sp.mark ? H * 0.1 : 0;
    const f = fitFont(c, info.label, W * 0.9 - ms - gap, H * 0.5, mk), tot = ms + gap + f.w, x0 = W / 2 - tot / 2, cy = info.branch ? H * 0.36 : H * 0.44;
    if (sp.mark && MARK[sp.mark]) MARK[sp.mark](c, x0 + ms / 2, cy, ms);
    c.font = mk(f.size);
    c.fillStyle = sp.fg;
    c.textAlign = "left";
    c.textBaseline = "middle";
    c.fillText(info.label, x0 + ms + gap, cy, f.w);
    if (info.branch) {
      c.font = `700 ${Math.round(H * 0.17)}px ${JP}`;
      c.textAlign = "center";
      c.fillStyle = sp.sub || sp.fg;
      c.fillText(info.branch, W / 2, H * 0.7, W * 0.8);
    }
    c.fillStyle = sp.edge || sp.bg;
    c.fillRect(0, 0, Math.max(2, W * 0.006), H);
  }
  // 絵を作る。type: "fascia" | "pole" | "board"。aspect = 看板の横 ÷ 縦(見た目)。絵は2のべき乗の大きさにして、横は詰めて描く
  function paint(type, kind, name, aspect, opt) {
    let info = find(kind, name);
    if (opt && opt.branch === false) info = Object.assign({}, info, { branch: "" }); // 支店名なし(チェーンで1枚の絵にするとき)
    const cv = document.createElement("canvas");
    const H = type === "fascia" ? 128 : 256, k = opt && opt.small ? 0.5 : 1; // small: 半分の細かさ(スマホ)
    let W = 256;
    if (type !== "pole") {
      const want = H * aspect * (type === "fascia" ? 0.4 : 0.9);
      W = 512;
      while (W < want && W < 2048) W *= 2;
    }
    cv.width = W * k;
    cv.height = H * k;
    const c = cv.getContext("2d");
    const WP = type === "pole" ? W : H * aspect; // 見た目どおりの横幅(点)
    c.save();
    c.scale((W * k) / WP, k);
    (type === "fascia" ? fascia : type === "board" ? board : pole)(c, WP, H, info, kind);
    c.restore();
    return { canvas: cv, info };
  }
  // 看板の地の色(給油機の帯など、文字のない所に使う)
  const tone = (kind, name) => {
    const sp = find(kind, name).spec;
    return (sp.st && sp.st.length ? sp.st[sp.st.length - 1][2] : null) || sp.bg;
  };
  return { find, paint, tone, norm };
})();
