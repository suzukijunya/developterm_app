// レースの相棒(モンスター)の3Dの姿を、部品から組み立てる(形・色・模様・羽ばたき)。
// レース(city.js の Mons)と、ガレージのモンスターのカード(押すと3Dで見る)の両方で使う。
// 2026-12-07 に city.js から分けた。中身は分ける前と同じ(姿を変えたら、ガレージのカードの絵 assets/mons も撮り直す)。

const MonBuild = (() => {
  const T = () => window.THREE;
  // 形の乱数(city.js の hash と同じ式。変えると姿が変わる)
  function hash(n) {
    let x = (n ^ 0x9e3779b9) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
    return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
  }

  // ---- モンスターの3Dの姿(ガレージで3Dモデルを登録していないカード用) ----
  // 種族ごとの形を、丸みのある管・回転体・羽・膜・布から細かく組み立てる。模様は自作の画像。
  // 高さ1ほど・足もとが原点・前が +x。userData.tick(t) で翼・首・尾・布が動く
  const ATTR_COL = { 風: [0x1f9e7a, 0x7dffd0], 炎: [0xb5341c, 0xffa040], 水: [0x1d5fb4, 0x70d0ff], 地: [0x7a5a2c, 0xf0d070], 光: [0xd8c070, 0xfff6c0], 闇: [0x3a2360, 0xc070ff] };
  const ICON_KIND = { "🐉": "dragon", "🐲": "dragon", "🐍": "serpent", "🦅": "bird", "🦉": "bird", "🐦": "bird", "🐧": "bird", "🦢": "bird", "🔥": "bird", "🐺": "beast", "🐯": "beast", "🦁": "beast", "🐻": "beast", "🦊": "beast", "🐇": "beast", "🐎": "beast", "🐃": "beast", "🐆": "beast", "🐗": "beast", "🦌": "beast", "🐕": "beast", "🐢": "beast", "⚙️": "machine", "🤖": "machine", "🛸": "machine", "🌀": "machine", "🏎️": "machine", "🚀": "machine", "🎵": "mage", "🎼": "mage", "🧙": "mage", "🔮": "mage", "🛡️": "knight", "⚔️": "knight", "🗡️": "knight", "🏃": "knight", "🗿": "golem", "💀": "spirit", "👻": "spirit", "🌑": "spirit", "💫": "spirit", "😈": "spirit", "👼": "spirit" };
  const RACE_KIND = { 戦士: "knight", 獣: "beast", 鳥獣: "bird", ドラゴン: "dragon", 機械: "machine", 魔法使い: "mage", 魚: "serpent", 水: "serpent", 昆虫: "insect", 岩石: "golem", 植物: "mage", アンデット: "spirit", 悪魔: "spirit", 天使: "spirit", 雷: "crystal", シンクロ: "dragon" };
  const SPECIAL = { "スプロケット・パラディン": "gearPaladin", "スプロケット・エンペラー": "gearEmperor", "ケイデンス・ナイト": "runeKnight", "グランピーク・ギガス": "peakGiant", "ミッドナイト・ランタン・レイス": "lanternWraith", "クロノ・トライアル・ゼファー": "chronoKnight", "ボルテックス・スプリント・ライノ": "voltRhino", "ヘリオス・サミット・ドラゴン": "heliosDragon", "ゼニス・ヴェロ・フェニックス": "zenithPhoenix" };
  // 専用の姿の土台になる種族(書いていなければ騎士)と、体の模様(書いていなければ種族の模様)
  const SP_KIND = { peakGiant: "golem", lanternWraith: "spirit", voltRhino: "beast", heliosDragon: "dragon", zenithPhoenix: "bird" };
  const SP_SKIN = { voltRhino: "plate" };
  // 形と模様は種類ごとに1回だけ作って、同じ種類のモンスターで使い回す
  const GEO = new Map(), TEXC = new Map();
  // STATIC: 使い回す形(動かない形)。BAKE / BGEO: 動かない部品を1つにまとめた結果(同じカードなら使い回す)
  const STATIC = new WeakSet(), BAKE = new Map(), BGEO = new Map();
  const G = (key, f) => {
    let g = GEO.get(key);
    if (!g) (GEO.set(key, (g = f())), STATIC.add(g));
    return g;
  };
  // 模様の画像(白黒。色は材質の色を掛ける)
  const tile9 = (f) => {
    for (const dx of [-256, 0, 256]) for (const dy of [-256, 0, 256]) f(dx, dy);
  };
  const cracks = (r) => {
    const out = [];
    for (let i = 0; i < 13; i++) {
      let x = r() * 256, y = r() * 256, a = r() * 6.28;
      const p = [[x, y]];
      for (let k = 0; k < 9; k++) ((a += (r() - 0.5) * 1.5), (x += Math.cos(a) * 15), (y += Math.sin(a) * 15), p.push([x, y]));
      out.push(p);
    }
    return out;
  };
  const glyph = (c, r, x, y, s) => {
    c.beginPath();
    for (let k = 0; k < 4; k++) {
      const ax = x + (Math.floor(r() * 3) - 1) * s, ay = y + (Math.floor(r() * 4) - 1.5) * s * 0.7, bx = x + (Math.floor(r() * 3) - 1) * s, by = y + (Math.floor(r() * 4) - 1.5) * s * 0.7;
      c.moveTo(ax, ay);
      r() < 0.3 ? c.arc(ax, ay, s * 0.45, 0, 3.6) : c.lineTo(bx, by);
    }
    c.stroke();
  };
  const PAINT = {
    scale(c) {
      c.fillStyle = "#444";
      c.fillRect(0, 0, 256, 256);
      for (let row = 9; row >= -1; row--)
        for (let col = -1; col < 9; col++) {
          const x = col * 32 + (row & 1 ? 16 : 0), y = row * 32;
          const g = c.createRadialGradient(x, y - 9, 2, x, y, 22);
          g.addColorStop(0, "#fff");
          g.addColorStop(0.65, "#b8b8b8");
          g.addColorStop(0.9, "#707070");
          g.addColorStop(1, "#101010");
          c.fillStyle = g;
          c.beginPath();
          c.arc(x, y, 22, 0, 7);
          c.fill();
        }
    },
    fur(c, r) {
      c.fillStyle = "#909090";
      c.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 1100; i++) {
        const x = r() * 256, y = r() * 256, l = 14 + r() * 30, v = (80 + r() * 170) | 0, b1 = (r() - 0.5) * 6, b2 = (r() - 0.5) * 9;
        c.strokeStyle = `rgb(${v},${v},${v})`;
        c.lineWidth = 1 + r() * 1.6;
        for (const dy of [0, -256]) (c.beginPath(), c.moveTo(x, y + dy), c.quadraticCurveTo(x + b1, y + dy + l / 2, x + b2, y + dy + l), c.stroke());
      }
    },
    feather(c) {
      let g = c.createLinearGradient(0, 256, 0, 0);
      g.addColorStop(0, "#cfcfcf");
      g.addColorStop(0.55, "#f6f6f6");
      g.addColorStop(0.8, "#9c9c9c");
      g.addColorStop(1, "#303030");
      c.fillStyle = g;
      c.fillRect(0, 0, 256, 256);
      c.strokeStyle = "rgba(20,20,20,0.33)";
      c.lineWidth = 1.3;
      for (let y = -60; y < 320; y += 7) (c.beginPath(), c.moveTo(0, y), c.lineTo(128, y + 44), c.lineTo(256, y), c.stroke());
      c.strokeStyle = "#fff";
      c.lineWidth = 8;
      (c.beginPath(), c.moveTo(128, 256), c.lineTo(128, 0), c.stroke());
      c.strokeStyle = "rgba(0,0,0,0.45)";
      c.lineWidth = 1.5;
      for (const x of [122, 134]) (c.beginPath(), c.moveTo(x, 256), c.lineTo(x, 0), c.stroke());
      g = c.createLinearGradient(0, 0, 256, 0);
      g.addColorStop(0, "rgba(0,0,0,0.5)");
      g.addColorStop(0.2, "rgba(0,0,0,0)");
      g.addColorStop(0.8, "rgba(0,0,0,0)");
      g.addColorStop(1, "rgba(0,0,0,0.5)");
      c.fillStyle = g;
      c.fillRect(0, 0, 256, 256);
    },
    // 翼の膜: 下(手首)から上(ふち)へ血管が枝分かれする
    membrane(c, r) {
      let g = c.createLinearGradient(0, 256, 0, 0);
      g.addColorStop(0, "#f0f0f0");
      g.addColorStop(0.7, "#b0b0b0");
      g.addColorStop(1, "#4a4a4a");
      c.fillStyle = g;
      c.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 70; i++) {
        const x = r() * 256, y = r() * 256, s = 8 + r() * 22;
        g = c.createRadialGradient(x, y, 0, x, y, s);
        g.addColorStop(0, `rgba(${r() < 0.5 ? "0,0,0" : "255,255,255"},0.13)`);
        g.addColorStop(1, "rgba(0,0,0,0)");
        c.fillStyle = g;
        c.fillRect(x - s, y - s, s * 2, s * 2);
      }
      c.strokeStyle = "rgba(15,15,15,0.5)";
      const vein = (x, y, a, w, d) => {
        for (let k = 0; k < 7 && y > -5; k++) {
          const nx = x + Math.sin(a) * 15, ny = y - Math.cos(a) * 15;
          c.lineWidth = w;
          (c.beginPath(), c.moveTo(x, y), c.lineTo(nx, ny), c.stroke());
          ((x = nx), (y = ny), (a += (r() - 0.5) * 0.5), (w *= 0.9));
          if (d < 2 && r() < 0.4) vein(x, y, a + (r() < 0.5 ? 0.7 : -0.7), w * 0.7, d + 1);
        }
      };
      for (let i = 0; i < 12; i++) vein(8 + i * 21 + r() * 8, 256, (r() - 0.5) * 0.3, 2.6, 0);
      vein(128, 150, 0, 2, 0);
    },
    plate(c, r) {
      c.fillStyle = "#d4d4d4";
      c.fillRect(0, 0, 256, 256);
      // ヘアライン(みがいた金属の細いすじ)
      for (let i = 0; i < 900; i++) {
        const v = r() < 0.5 ? 0 : 255;
        c.fillStyle = `rgba(${v},${v},${v},0.05)`;
        c.fillRect(r() * 256, r() * 256, 30 + r() * 120, 1);
      }
      // 板の合わせ目: 幅のあるやわらかい溝(法線の画像にすると面取りに見える)と、ふちの細い光
      const groove = (x0, y0, x1, y1) => {
        for (const [w, al] of [[11, 0.14], [6, 0.3], [2.2, 0.95]]) ((c.strokeStyle = `rgba(16,16,16,${al})`), (c.lineWidth = w), c.beginPath(), c.moveTo(x0, y0), c.lineTo(x1, y1), c.stroke());
        const nx = y1 === y0 ? 0 : 4.5, ny = y1 === y0 ? 4.5 : 0;
        ((c.strokeStyle = "rgba(255,255,255,0.55)"), (c.lineWidth = 1.1), c.beginPath(), c.moveTo(x0 + nx, y0 + ny), c.lineTo(x1 + nx, y1 + ny), c.stroke());
      };
      for (const e of [0, 256]) (groove(e, 0, e, 256), groove(0, e, 256, e));
      groove(0, 152, 256, 152);
      groove(128, 0, 128, 152);
      // 鋲は合わせ目の角にだけ
      for (const [rx, ry] of [[16, 16], [112, 16], [144, 16], [240, 16], [16, 168], [240, 168]]) {
        const g = c.createRadialGradient(rx - 1.2, ry - 1.2, 0.5, rx, ry, 5);
        g.addColorStop(0, "#fff");
        g.addColorStop(0.5, "#aaa");
        g.addColorStop(1, "#333");
        c.fillStyle = g;
        c.beginPath();
        c.arc(rx, ry, 4.2, 0, 7);
        c.fill();
      }
    },
    // 角・爪・歯: 根元から先へ(下→上)。成長の輪と、たてのすじ。先は少し色が濃い
    horn(c, r) {
      const g = c.createLinearGradient(0, 256, 0, 0);
      g.addColorStop(0, "#b9b9b9");
      g.addColorStop(0.18, "#f4f4f4");
      g.addColorStop(0.7, "#ffffff");
      g.addColorStop(1, "#a8a8a8");
      c.fillStyle = g;
      c.fillRect(0, 0, 256, 256);
      for (let y = 250; y > 60; y -= 7 + r() * 9) ((c.strokeStyle = `rgba(30,30,30,${0.1 + r() * 0.22})`), (c.lineWidth = 1 + r() * 2), c.beginPath(), c.moveTo(0, y), c.bezierCurveTo(80, y + 4, 170, y - 4, 256, y), c.stroke());
      for (let i = 0; i < 70; i++) {
        const x = r() * 256;
        c.strokeStyle = `rgba(${r() < 0.5 ? "0,0,0" : "255,255,255"},0.1)`;
        c.lineWidth = 1 + r() * 2;
        for (const dx of [0, -256]) (c.beginPath(), c.moveTo(x + dx, 256), c.lineTo(x + dx + (r() - 0.5) * 14, 0), c.stroke());
      }
    },
    // 鎧・機械の光る線
    plateE(c) {
      c.fillStyle = "#000";
      c.fillRect(0, 0, 256, 256);
      c.strokeStyle = "#fff";
      c.shadowColor = "#fff";
      c.shadowBlur = 7;
      c.lineWidth = 3.5;
      c.lineCap = "round";
      const L = (...p) => {
        c.beginPath();
        c.moveTo(p[0], p[1]);
        for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]);
        c.stroke();
      };
      L(24, 64, 60, 64, 76, 48, 104, 48);
      L(24, 84, 70, 84);
      for (let k = 0; k < 3; k++) L(152, 130 + k * 34, 192, 160 + k * 34, 232, 130 + k * 34);
      (c.beginPath(), c.arc(64, 192, 30, 0.4, 5.6), c.stroke());
      (c.beginPath(), c.arc(64, 192, 10, 0, 7), c.stroke());
      for (let k = 0; k < 4; k++) L(152 + k * 22, 30, 164 + k * 22, 30);
      L(152, 56, 232, 56);
    },
    rock(c, r) {
      const cr = cracks(r);
      c.fillStyle = "#9a9a9a";
      c.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 300; i++) {
        const x = r() * 256, y = r() * 256, s = 6 + r() * 26, v = r() < 0.5 ? "0,0,0" : "255,255,255";
        tile9((dx, dy) => {
          const g = c.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, s);
          g.addColorStop(0, `rgba(${v},0.16)`);
          g.addColorStop(1, `rgba(${v},0)`);
          c.fillStyle = g;
          c.fillRect(x + dx - s, y + dy - s, s * 2, s * 2);
        });
      }
      for (let i = 0; i < 1800; i++) ((c.fillStyle = `rgba(0,0,0,${r() * 0.35})`), c.fillRect(r() * 256, r() * 256, 1.5, 1.5));
      c.lineJoin = "round";
      for (const [w, col] of [[7, "rgba(0,0,0,0.35)"], [3.5, "#0c0c0c"]])
        for (const p of cr)
          tile9((dx, dy) => {
            c.strokeStyle = col;
            c.lineWidth = w;
            c.beginPath();
            p.forEach((q, i) => (i ? c.lineTo(q[0] + dx, q[1] + dy) : c.moveTo(q[0] + dx, q[1] + dy)));
            c.stroke();
          });
    },
    // 岩のひびの中の光
    rockE(c, r) {
      const cr = cracks(r);
      c.fillStyle = "#000";
      c.fillRect(0, 0, 256, 256);
      c.strokeStyle = "#fff";
      c.shadowColor = "#fff";
      c.shadowBlur = 5;
      c.lineWidth = 2.2;
      c.lineJoin = "round";
      for (const p of cr)
        tile9((dx, dy) => {
          c.beginPath();
          p.forEach((q, i) => (i ? c.lineTo(q[0] + dx, q[1] + dy) : c.moveTo(q[0] + dx, q[1] + dy)));
          c.stroke();
        });
    },
    cloth(c, r) {
      c.fillStyle = "#b6b6b6";
      c.fillRect(0, 0, 256, 256);
      for (let y = 0; y < 256; y += 4) ((c.fillStyle = "rgba(0,0,0,0.13)"), c.fillRect(0, y, 256, 1.5));
      for (let x = 0; x < 256; x += 4) ((c.fillStyle = "rgba(255,255,255,0.1)"), c.fillRect(x, 0, 1.5, 256));
      for (let i = 0; i < 400; i++) ((c.fillStyle = `rgba(0,0,0,${r() * 0.12})`), c.fillRect(r() * 256, r() * 256, 2 + r() * 10, 2));
      // すその飾り帯
      c.fillStyle = "#f4f4f4";
      c.fillRect(0, 214, 256, 30);
      c.fillStyle = "#333";
      c.fillRect(0, 212, 256, 3);
      c.fillRect(0, 243, 256, 3);
      for (let x = 16; x < 256; x += 32) (c.beginPath(), c.moveTo(x, 219), c.lineTo(x + 9, 229), c.lineTo(x, 239), c.lineTo(x - 9, 229), c.fill());
    },
    clothE(c, r) {
      c.fillStyle = "#000";
      c.fillRect(0, 0, 256, 256);
      c.strokeStyle = "#fff";
      c.shadowColor = "#fff";
      c.shadowBlur = 5;
      c.lineWidth = 3;
      for (let k = 0; k < 6; k++) glyph(c, r, 22 + k * 42.6, 170, 11);
      c.lineWidth = 2;
      for (const y of [140, 200]) (c.beginPath(), c.moveTo(0, y), c.lineTo(256, y), c.stroke());
    },
    // 魔法陣の帯(横に1周ぶん)
    rune(c, r) {
      c.fillStyle = "#000";
      c.fillRect(0, 0, 256, 256);
      c.strokeStyle = "#fff";
      c.shadowColor = "#fff";
      c.shadowBlur = 8;
      c.lineWidth = 9;
      c.lineCap = "round";
      for (let k = 0; k < 5; k++) glyph(c, r, 26 + k * 51.2, 128, 30);
      c.lineWidth = 10;
      for (const y of [22, 234]) (c.beginPath(), c.moveTo(0, y), c.lineTo(256, y), c.stroke());
      for (let k = 0; k < 5; k++) (c.beginPath(), c.arc(k * 51.2, 128, 5, 0, 7), c.stroke());
    },
    chitin(c, r) {
      c.fillStyle = "#b0b0b0";
      c.fillRect(0, 0, 256, 256);
      for (let x = 0; x < 256; x += 16) {
        const g = c.createLinearGradient(x, 0, x + 16, 0);
        g.addColorStop(0, "rgba(0,0,0,0.3)");
        g.addColorStop(0.5, "rgba(255,255,255,0.25)");
        g.addColorStop(1, "rgba(0,0,0,0.3)");
        c.fillStyle = g;
        c.fillRect(x, 0, 16, 256);
      }
      for (let i = 0; i < 700; i++) ((c.fillStyle = `rgba(0,0,0,${0.1 + r() * 0.3})`), c.beginPath(), c.arc(r() * 256, r() * 256, 0.8 + r() * 1.6, 0, 7), c.fill());
      for (let y = 0; y < 256; y += 64) ((c.fillStyle = "rgba(0,0,0,0.35)"), c.fillRect(0, y, 256, 3));
    },
    // 虫の羽(白いところほど濃い)
    wingI(c, r) {
      c.fillStyle = "#3a3a3a";
      c.fillRect(0, 0, 256, 256);
      c.strokeStyle = "#fff";
      c.lineWidth = 3;
      for (let k = 0; k < 6; k++) (c.beginPath(), c.moveTo(20 + k * 8, 256), c.bezierCurveTo(10 + k * 30, 180, 20 + k * 44, 90, 60 + k * 30, 0), c.stroke());
      c.lineWidth = 1.6;
      for (let i = 0; i < 60; i++) {
        const x = r() * 256, y = r() * 256;
        (c.beginPath(), c.moveTo(x, y), c.lineTo(x + 20 + r() * 26, y + (r() - 0.5) * 24), c.stroke());
      }
      const g = c.createLinearGradient(0, 60, 0, 0);
      g.addColorStop(0, "rgba(255,255,255,0)");
      g.addColorStop(1, "rgba(255,255,255,0.7)");
      c.fillStyle = g;
      c.fillRect(0, 0, 256, 60);
    },
  };
  function tex(kind, rx = 1, ry = 1) {
    const key = kind + "|" + rx + "|" + ry;
    if (TEXC.has(key)) return TEXC.get(key);
    const THREE = T();
    let base = TEXC.get(kind);
    if (!base) {
      const cv = document.createElement("canvas");
      // 4Kで近くに寄ってもぼやけないよう、2倍の細かさで描く(描く側の座標は256のまま)
      cv.width = cv.height = 512;
      let sd = 11;
      const r = () => (sd = (Math.imul(sd, 1103515245) + 12345) >>> 0) / 4294967296;
      const c2 = cv.getContext("2d", { willReadFrequently: true });
      c2.scale(2, 2);
      PAINT[kind](c2, r);
      base = new THREE.CanvasTexture(cv);
      base.wrapS = base.wrapT = THREE.RepeatWrapping;
      base.encoding = THREE.sRGBEncoding;
      base.anisotropy = 8;
      base.userData = { kind, rx: 1, ry: 1 };
      TEXC.set(kind, base);
    }
    const t = base.clone();
    t.repeat.set(rx, ry);
    t.userData = { kind, rx, ry };
    t.needsUpdate = true;
    TEXC.set(key, t);
    return t;
  }
  // 模様の明るさを高さとみなして作る画像。what = "n": でこぼこの向き(法線。光の当たり方が細かく変わる) / "r": つやのむら(くぼみはつやが消える)
  function dtex(kind, rx, ry, what) {
    const key = what + ":" + kind + "|" + rx + "|" + ry;
    if (TEXC.has(key)) return TEXC.get(key);
    const THREE = T();
    let base = TEXC.get(what + ":" + kind);
    if (!base) {
      tex(kind);
      const src = TEXC.get(kind).image, W = src.width, d = src.getContext("2d").getImageData(0, 0, W, W).data;
      const cv = document.createElement("canvas");
      cv.width = cv.height = W;
      const c = cv.getContext("2d"), im = c.createImageData(W, W), o = im.data;
      const h = (x, y) => d[(((y + W) % W) * W + ((x + W) % W)) * 4] / 255;
      for (let y = 0; y < W; y++)
        for (let x = 0; x < W; x++) {
          const i = (y * W + x) * 4;
          if (what === "n") {
            const ks = (1.5 * W) / 256, dx = (h(x + 1, y) - h(x - 1, y) + (h(x + 2, y) - h(x - 2, y)) * 0.5) * ks, dy = (h(x, y + 1) - h(x, y - 1) + (h(x, y + 2) - h(x, y - 2)) * 0.5) * ks, l = 1 / Math.hypot(dx, dy, 1);
            o[i] = (-dx * l * 0.5 + 0.5) * 255;
            o[i + 1] = (dy * l * 0.5 + 0.5) * 255;
            o[i + 2] = (l * 0.5 + 0.5) * 255;
          } else o[i] = o[i + 1] = o[i + 2] = (1 - 0.42 * h(x, y)) * 255;
          o[i + 3] = 255;
        }
      c.putImageData(im, 0, 0);
      base = new THREE.CanvasTexture(cv);
      base.wrapS = base.wrapT = THREE.RepeatWrapping;
      base.anisotropy = 8;
      TEXC.set(what + ":" + kind, base);
    }
    const t = base.clone();
    t.repeat.set(rx, ry);
    t.needsUpdate = true;
    TEXC.set(key, t);
    return t;
  }
  // 目の画像: 球の上の極(+y)がひとみの中心。虹彩のすじ・ふちの暗い輪・ひとみ(たて長 or 丸)・光の点
  function eyeTex(slit) {
    const key = "eye:" + (slit ? 1 : 0);
    if (TEXC.has(key)) return TEXC.get(key);
    const W = 256, H = 128, cv = document.createElement("canvas");
    cv.width = W;
    cv.height = H;
    const c = cv.getContext("2d"), im = c.createImageData(W, H), o = im.data;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const th = ((y + 0.5) / H) * Math.PI, ph = ((x + 0.5) / W) * 6.2832, rr = th < Math.PI / 2 ? Math.sin(th) : 2, px = -Math.cos(ph) * rr, pz = Math.sin(ph) * rr;
        let v = 0.07;
        if (rr < 0.74) {
          const st = 0.5 + 0.5 * Math.sin(ph * 23 + Math.sin(ph * 7) * 2), q = rr / 0.74;
          v = (0.5 + 0.5 * Math.sin(q * 3.0)) * (0.72 + 0.28 * st) * (q > 0.86 ? 1 - (q - 0.86) * 5.5 : 1);
          const pu = slit ? Math.hypot(px / 0.11, pz / 0.56) : rr / 0.3;
          if (pu < 1) v = 0.0;
          else if (pu < 1.25) v *= (pu - 1) * 4;
        }
        const g1 = Math.hypot(px - 0.2, pz + 0.26), g2 = Math.hypot(px + 0.16, pz - 0.2);
        if (g1 < 0.13) v = Math.max(v, 1.6 * (1 - g1 / 0.13));
        if (g2 < 0.06) v = Math.max(v, 1 - g2 / 0.06);
        const i = (y * W + x) * 4;
        o[i] = o[i + 1] = o[i + 2] = Math.min(255, v * 255);
        o[i + 3] = 255;
      }
    c.putImageData(im, 0, 0);
    const t = new (T().CanvasTexture)(cv);
    t.encoding = T().sRGBEncoding;
    t.anisotropy = 4;
    TEXC.set(key, t);
    return t;
  }
  // ---- 材質に足す見た目(どの材質にも同じ書き足しをする) ----
  // ふちの光(建物や夜空にとけこまない)・背の濃い色・光る線の明滅・翼を透ける日の光・現れる/消えるときの欠け方・打たれたときの光
  const FX_PARS = `
varying vec3 vMonW;
varying vec3 vMonL;
uniform float uVis, uMix, uMonY, uMonH, uPulse, uFlash, uRimK, uFill;
uniform vec3 uRimC, uFlashC, uTone;
float monE = 0.0;
float monN(vec3 p) {
vec3 i = floor(p), f = fract(p);
f = f * f * (3.0 - 2.0 * f);
float n = dot(i, vec3(1.0, 57.0, 113.0));
vec4 a = fract(sin(vec4(n, n + 1.0, n + 57.0, n + 58.0)) * 43758.5453), b = fract(sin(vec4(n + 113.0, n + 114.0, n + 170.0, n + 171.0)) * 43758.5453);
vec4 c = mix(a, b, f.z);
vec2 d = mix(c.xy, c.zw, f.y);
return mix(d.x, d.y, f.x);
}`;
  const FX_CUT = `
if (uVis < 1.19) {
float mh = clamp((vMonW.y - uMonY) / uMonH, 0.0, 1.0), mn = monN(vMonL * 15.0) * 0.6 + monN(vMonL * 41.0) * 0.4;
float me = mix(mh, mn, uMix) * 0.82 + mn * 0.18;
if (me > uVis) discard;
monE = smoothstep(0.09, 0.0, uVis - me);
}`;
  const FX_TONE = `
#ifdef MON_TONE
diffuseColor.rgb *= mix(vec3(1.0), uTone, smoothstep(-0.15, 0.8, inverseTransformDirection(normal, viewMatrix).y));
#endif`;
  const FX_LIT = `
{
float mfr = pow(1.0 - saturate(abs(dot(normalize(vViewPosition), normal))), 3.0);
#ifdef MON_SSS
mfr *= 0.25;
#endif
outgoingLight += uRimC * mfr * uRimK;
#if defined(MON_SSS) && NUM_DIR_LIGHTS > 0
outgoingLight += diffuseColor.rgb * directionalLights[0].color * saturate(dot(-normal, directionalLights[0].direction)) * 0.5;
#endif
outgoingLight += diffuseColor.rgb * uFill;
outgoingLight = mix(outgoingLight, uFlashC, uFlash);
outgoingLight += uRimC * monE * 7.0;
}`;
  const FX_FLAT = `
outgoingLight = mix(outgoingLight, uFlashC, uFlash * 0.6);
outgoingLight += uRimC * monE * 7.0;`;
  function fx(mat, U) {
    if (mat.userData.fxOn) return;
    mat.userData.fxOn = true;
    if (mat.isSpriteMaterial) {
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uFade = U.uFade;
        sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nuniform float uFade;").replace("#include <output_fragment>", "diffuseColor.a *= uFade;\n#include <output_fragment>");
      };
      mat.customProgramCacheKey = () => "monfx:s";
      return;
    }
    const lit = !!(mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial), f = mat.userData.fxf || {};
    if (!lit && !mat.isMeshBasicMaterial) return;
    const def = (mat.defines = mat.defines || {});
    if (lit && f.tone) def.MON_TONE = 1;
    if (lit && f.sss) def.MON_SSS = 1;
    if (lit && mat.emissiveMap) def.MON_PULSE = 1;
    const tone = { value: f.tone || new (T().Color)(1, 1, 1) };
    mat.onBeforeCompile = (sh) => {
      for (const k of ["uVis", "uMix", "uMonY", "uMonH", "uPulse", "uFlash", "uFlashC", "uRimC", "uRimK", "uFill"]) sh.uniforms[k] = U[k];
      sh.uniforms.uTone = tone;
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vMonW;\nvarying vec3 vMonL;").replace("#include <project_vertex>", "#include <project_vertex>\nvMonL = position;\nvMonW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      let fs = sh.fragmentShader.replace("#include <common>", "#include <common>" + FX_PARS).replace("#include <clipping_planes_fragment>", "#include <clipping_planes_fragment>" + FX_CUT);
      if (lit) fs = fs.replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>" + FX_TONE).replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\n#ifdef MON_PULSE\ntotalEmissiveRadiance *= uPulse;\n#endif").replace("#include <output_fragment>", FX_LIT + "\n#include <output_fragment>");
      else fs = fs.replace("#include <output_fragment>", FX_FLAT + "\n#include <output_fragment>");
      sh.fragmentShader = fs;
    };
    mat.customProgramCacheKey = () => "monfx:" + (lit ? 1 : 0);
  }
  // ぼんやりした光の玉(目・核のまわり)
  function glowTex() {
    if (TEXC.has("glow")) return TEXC.get("glow");
    const cv = document.createElement("canvas");
    cv.width = cv.height = 128;
    const c = cv.getContext("2d"), g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.25, "rgba(255,255,255,0.45)");
    g.addColorStop(0.6, "rgba(255,255,255,0.1)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
    const t = new (T().CanvasTexture)(cv);
    TEXC.set("glow", t);
    return t;
  }
  const geoOf = (pos, nor, uv, idx) => {
    const THREE = T(), g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    if (nor) g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    if (!nor) g.computeVertexNormals();
    return g;
  };
  // 管: 中心線(点の列)にそって、太さを変えながら丸い断面を並べる。胴・首・腕・角に使う
  function sweep(P, R, o = {}) {
    const THREE = T(), nv = o.nv || 16, nu = o.nu || Math.max(10, (P.length - 1) * 7), ey = o.ey || 1, ez = o.ez || 1;
    const cur = new THREE.CatmullRomCurve3(P.map((p) => new THREE.Vector3(p[0], p[1], p[2] || 0)), false, "centripetal");
    const rc = typeof R === "function" ? null : new THREE.CatmullRomCurve3(R.map((r, i) => new THREE.Vector3(r, i, 0)), false, "centripetal");
    const rad = (u) => Math.max(0.0004, (rc ? rc.getPoint(u).x : R(u)) * (o.rf ? o.rf(u) : 1));
    const pos = [], nor = [], uv = [], idx = [];
    const C = new THREE.Vector3(), Tn = new THREE.Vector3(), N = new THREE.Vector3(), B = new THREE.Vector3(), a1 = new THREE.Vector3(), a2 = new THREE.Vector3(), n = new THREE.Vector3();
    const Z = new THREE.Vector3(0, 0, 1), Y = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i <= nu; i++) {
      const u = i / nu, e = 0.5 / nu, u1 = Math.min(1, u + e), u0 = Math.max(0, u - e);
      cur.getPoint(u, C);
      cur.getTangent(u, Tn);
      N.crossVectors(Math.abs(Tn.z) < 0.95 ? Z : Y, Tn).normalize();
      B.crossVectors(Tn, N);
      const r = rad(u), dr = (rad(u1) - rad(u0)) / Math.max(1e-5, cur.getPoint(u1, a1).distanceTo(cur.getPoint(u0, a2)));
      for (let j = 0; j <= nv; j++) {
        const a = (j / nv) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        pos.push(C.x + r * (ca * ey * N.x + sa * ez * B.x), C.y + r * (ca * ey * N.y + sa * ez * B.y), C.z + r * (ca * ey * N.z + sa * ez * B.z));
        n.set(0, 0, 0).addScaledVector(N, ca / ey).addScaledVector(B, sa / ez).normalize().addScaledVector(Tn, -Math.max(-3, Math.min(3, dr))).normalize();
        nor.push(n.x, n.y, n.z);
        uv.push(j / nv, u);
      }
    }
    for (let i = 0; i < nu; i++)
      for (let j = 0; j < nv; j++) {
        const a = i * (nv + 1) + j, b = a + nv + 1;
        idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
    return geoOf(pos, nor, uv, idx);
  }
  // いくつもの形を1つにまとめる(歯・とげ・羽などの細かい部品を1回で描くため)。
  // parts = [形, 行列, 骨の番号, 裏返すか]。骨の番号があれば、頂点ごとに「どの骨について動くか」も書きこむ
  function merge(parts) {
    const THREE = T(), pos = [], nor = [], uv = [], idx = [], bone = [], v = new THREE.Vector3(), nm = new THREE.Matrix3();
    const skin = parts.length && parts[0][2] != null;
    let base = 0;
    for (const [g, m, bi, fl] of parts) {
      const p = g.attributes.position, n = g.attributes.normal, t = g.attributes.uv, flip = m.determinant() < 0 !== !!fl;
      nm.getNormalMatrix(m);
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(m);
        pos.push(v.x, v.y, v.z);
        v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
        nor.push(v.x, v.y, v.z);
        uv.push(t ? t.getX(i) : 0, t ? t.getY(i) : 0);
        if (skin) bone.push(bi, 0, 0, 0);
      }
      const ix = g.index ? g.index.array : null, cnt = ix ? ix.length : p.count;
      for (let k = 0; k < cnt; k += 3) {
        const a = base + (ix ? ix[k] : k), b = base + (ix ? ix[k + 1] : k + 1), c = base + (ix ? ix[k + 2] : k + 2);
        flip ? idx.push(a, c, b) : idx.push(a, b, c);
      }
      base += p.count;
    }
    const out = geoOf(pos, nor, uv, idx);
    if (skin) {
      out.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(bone, 4));
      const w = new Float32Array(bone.length);
      for (let i = 0; i < w.length; i += 4) w[i] = 1;
      out.setAttribute("skinWeight", new THREE.BufferAttribute(w, 4));
    }
    return out;
  }
  // 膜: 付け根 W から、となり合う骨の先どうしの間に張る。ふちは内へえぐれ、中ほどはふくらむ
  function membrane(W, tips, sag, billow) {
    const ns = 8, nt = 8, pos = [], uv = [], idx = [], n = tips.length - 1;
    for (let f = 0; f < n; f++) {
      const A = tips[f], B = tips[f + 1], b0 = pos.length / 3, sg = Array.isArray(sag) ? sag[f] : sag;
      for (let i = 0; i <= ns; i++)
        for (let j = 0; j <= nt; j++) {
          const s = i / ns, t = j / nt, e = s * (1 - sg * Math.sin(Math.PI * t) * s), bl = billow * Math.sin(Math.PI * t) * Math.sin(Math.PI * Math.min(1, s * 1.15));
          pos.push(W[0] + ((A[0] - W[0]) * (1 - t) + (B[0] - W[0]) * t) * e, W[1] + ((A[1] - W[1]) * (1 - t) + (B[1] - W[1]) * t) * e + bl, W[2] + ((A[2] - W[2]) * (1 - t) + (B[2] - W[2]) * t) * e);
          uv.push((f + t) / n, s);
        }
      for (let i = 0; i < ns; i++)
        for (let j = 0; j < nt; j++) {
          const a = b0 + i * (nt + 1) + j, b = a + nt + 1;
          idx.push(a, b, a + 1, a + 1, b, b + 1);
        }
    }
    return geoOf(pos, null, uv, idx);
  }
  // 布(マント・すそ・リボン): 格子の点を式で動かす。closed は筒(横が1周つながる)
  function sheet(nu, nv, fn, closed) {
    const pos = new Array((nu + 1) * (nv + 1) * 3).fill(0), uv = [], idx = [], o = [0, 0, 0];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) uv.push(i / nu, 1 - j / nv);
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const a = j * (nu + 1) + i, b = a + nu + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    const g = geoOf(pos, null, uv, idx), p = g.attributes.position, nr = g.attributes.normal;
    const upd = (t) => {
      for (let j = 0; j <= nv; j++)
        for (let i = 0; i <= nu; i++) {
          fn(i / nu, j / nv, t, o);
          p.setXYZ(j * (nu + 1) + i, o[0], o[1], o[2]);
        }
      p.needsUpdate = true;
      g.computeVertexNormals();
      if (closed)
        for (let j = 0; j <= nv; j++) {
          const a = j * (nu + 1), b = a + nu, x = nr.getX(a) + nr.getX(b), y = nr.getY(a) + nr.getY(b), z = nr.getZ(a) + nr.getZ(b), l = Math.hypot(x, y, z) || 1;
          nr.setXYZ(a, x / l, y / l, z / l);
          nr.setXYZ(b, x / l, y / l, z / l);
        }
    };
    upd(0);
    return { g, upd };
  }
  function proc(m, side) {
    const THREE = T();
    const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
    let hsh = 7;
    for (const ch of String(m.name)) hsh = (Math.imul(hsh, 31) + ch.codePointAt(0)) >>> 0;
    const rnd = (n) => hash(hsh + n * 97);
    // 種族: カードの種族(「機械族/シンクロ」なら機械)を先に見る。わからないシンクロ・エースは竜
    const cardRace = typeof MonsterArt !== "undefined" && MonsterArt.CARD && MonsterArt.CARD[m.name] ? String(MonsterArt.CARD[m.name].type || "").split("族")[0] : "";
    // 名前で決まる専用の姿(騎士の形に、専用の部品を足す)
    const sp = SPECIAL[m.name] || null;
    const kind = sp ? SP_KIND[sp] || "knight" : RACE_KIND[m.race] || RACE_KIND[cardRace] || (m.ace || m.synchro ? "dragon" : null) || ICON_KIND[m.icon] || ["knight", "beast", "dragon", "bird", "machine", "mage", "spirit"][hsh % 7];
    // 専用の姿は、自分の側ならカードの属性の色にする
    const mattr = m.attr || (sp && side === "you" && typeof MonsterArt !== "undefined" && MonsterArt.CARD[m.name] ? MonsterArt.CARD[m.name].attr : undefined);
    const pal = ATTR_COL[mattr] || (side === "opp" ? ATTR_COL.闇 : [[0x1f9e7a, 0x7dffd0], [0x1d5fb4, 0x70d0ff], [0xb5341c, 0xffa040], [0xd8c070, 0xfff6c0]][hsh % 4]);
    // 色は画面用の値なので、光の計算用に直す(直さないと白っぽくなる)
    const lin = (h) => new THREE.Color(h).convertSRGBToLinear();
    const base = new THREE.Color(pal[0]).offsetHSL((rnd(1) - 0.5) * 0.06, 0.1, (rnd(2) - 0.5) * 0.06).convertSRGBToLinear();
    const glow = new THREE.Color(pal[1]).offsetHSL(0, 0.2, -0.12).convertSRGBToLinear();
    const gold = m.ace || m.synchro || m.legend, dark = mattr === "闇" || (!ATTR_COL[mattr] && side === "opp");
    const metal = kind === "knight" || kind === "machine";
    // 格: 0=Lv3まで 1=Lv4〜6 2=Lv7〜9 3=Lv10以上(シンクロ・エースは1つ上) 4=伝説。高いほど金具が豪華になり、輪やかけらをまとう
    const lv = m.lv || 4;
    const tier = m.legend ? 4 : Math.min(3, (lv >= 10 ? 3 : lv >= 7 ? 2 : lv >= 4 ? 1 : 0) + (m.ace || m.synchro ? 1 : 0));
    // このモンスターの材質が共有する値(現れ方・明滅・打たれた光など。走行中に update が動かす)
    const U = { uVis: { value: 1.2 }, uMix: { value: 0 }, uMonY: { value: 0 }, uMonH: { value: 1 }, uPulse: { value: 1 }, uFlash: { value: 0 }, uFlashC: { value: new THREE.Color(1, 1, 1) }, uRimC: { value: glow.clone().lerp(new THREE.Color(1, 1, 1), 0.08) }, uRimK: { value: 0.3 }, uFill: { value: 0 }, uFade: { value: 1 } };
    // ---- 材質 ----
    // でこぼこは法線の画像で付ける(bumpMap で書いてあるものも、ここで法線とつやのむらに直す)
    const PM = (o) => {
      if (o.bumpMap && o.bumpMap.userData && o.bumpMap.userData.kind) {
        const d = o.bumpMap.userData, k = Math.min(1.8, 0.45 + (o.bumpScale || 0.004) * 75);
        o.normalMap = dtex(d.kind, d.rx, d.ry, "n");
        o.normalScale = new THREE.Vector2(k, k);
        if (!o.roughnessMap) o.roughnessMap = dtex(d.kind, d.rx, d.ry, "r");
        delete o.bumpMap;
        delete o.bumpScale;
      }
      const fxf = o.fxf;
      delete o.fxf;
      const mt = new THREE.MeshPhysicalMaterial(Object.assign({ envMapIntensity: 0.9 }, o));
      if (fxf) mt.userData.fxf = fxf;
      return mt;
    };
    const skinKind = SP_SKIN[sp] || { dragon: "scale", serpent: "scale", bird: "fur", beast: "fur", insect: "chitin", knight: "plate", machine: "plate", golem: "rock", mage: "cloth", spirit: "cloth", crystal: "plate" }[kind];
    const scaly = skinKind === "scale" || skinKind === "chitin", furry = skinKind === "fur"; // 毛・羽毛の体は、つやを消してやわらかく光らせる
    const sk = tex(skinKind, kind === "dragon" || kind === "serpent" ? 4 : 3, kind === "dragon" || kind === "serpent" ? 3 : 3);
    const bright = base.clone().multiplyScalar(1.5);
    // 背(上を向いた面)は濃く・少し色相をずらす。腹の明るい色との差で、形がはっきりする
    const toneC = new THREE.Color().setHSL(0, 0, 1);
    {
      const hs = {};
      base.getHSL(hs);
      toneC.setHSL((hs.h + (dark ? 0.06 : -0.045) + 1) % 1, 0.75, metal ? 0.42 : 0.3).lerp(new THREE.Color(1, 1, 1), metal ? 0.55 : 0.12);
    }
    const M1 = PM({ color: kind === "knight" && !sp ? base.clone().lerp(lin(dark ? 0x565a78 : 0xd4d8e2), 0.62).multiplyScalar(1.35) : bright, map: sk, bumpMap: sk, bumpScale: metal ? 0.004 : furry ? 0.006 : 0.011, metalness: metal ? 0.9 : furry ? 0.05 : 0.3, roughness: metal ? 0.3 : furry ? 0.66 : 0.45, clearcoat: furry ? 0.08 : 0.7, clearcoatRoughness: 0.25, sheen: furry ? 0.45 : 0, sheenRoughness: 0.5, sheenColor: furry ? bright.clone().lerp(lin(0xffffff), 0.2) : lin(0x000000), iridescence: scaly ? 0.14 + 0.08 * tier : 0, iridescenceIOR: 1.6, iridescenceThicknessRange: [180, 520], fxf: { tone: toneC } }); // 体
    const pt = tex("plate", 2, 2);
    // 金具: 格が上がるほど、鉄 → 鋼 → 白銀 → 金
    const trim = gold || tier >= 3 ? lin(0xe0a938) : kind === "knight" && !sp && !dark ? base.clone().multiplyScalar(0.3).lerp(lin(0xc79a3e), 0.4 + 0.2 * tier) : tier === 2 ? base.clone().multiplyScalar(0.3).lerp(lin(0xc4c8d6), 0.62) : tier === 1 ? base.clone().multiplyScalar(0.3).lerp(lin(0x6a7080), 0.3) : base.clone().multiplyScalar(0.3).addScalar(0.02);
    const M2 = PM({ color: trim, map: pt, bumpMap: pt, bumpScale: 0.004, metalness: 0.95, roughness: gold || tier >= 2 ? 0.24 : 0.34, clearcoat: 0.5, clearcoatRoughness: 0.2 }); // 鎧・金具
    const hn = tex("horn", 1, 1);
    const M3 = PM({ color: lin(dark ? 0x4a4152 : 0xf6ead0), map: hn, bumpMap: hn, bumpScale: 0.006, metalness: 0.05, roughness: 0.34, clearcoat: 0.9, clearcoatRoughness: 0.15 }); // 角・爪・歯
    const sk2 = tex(skinKind, 2, 8);
    const M4 = PM({ color: base.clone().lerp(lin(0xf4e8c8), 0.55), map: sk2, bumpMap: sk2, bumpScale: furry ? 0.004 : 0.006, metalness: furry ? 0.03 : 0.15, roughness: furry ? 0.7 : 0.5, clearcoat: furry ? 0.05 : 0.4 }); // 腹
    const GL = new THREE.MeshBasicMaterial({ color: glow.clone().multiplyScalar(1.7) }); // 光る部品
    const BK = new THREE.MeshStandardMaterial({ color: 0x06060a, roughness: 0.6, metalness: 0.2 });
    const GE = PM({ color: base.clone().multiplyScalar(0.35), map: pt, emissive: glow, emissiveIntensity: 2.2, emissiveMap: tex("plateE", 2, 2), metalness: 0.85, roughness: 0.32, clearcoat: 0.5 }); // 光る線の入った鎧
    const mt = tex("membrane");
    const WG = PM({ color: base.clone().multiplyScalar(1.1).lerp(glow, 0.25), map: mt, bumpMap: mt, bumpScale: 0.006, side: THREE.DoubleSide, metalness: 0.1, roughness: 0.5, clearcoat: 0.3, emissive: glow, emissiveIntensity: 0.22, emissiveMap: mt, fxf: { sss: 1 } }); // 膜(日の光が透ける)
    const ft = tex("feather");
    const FT0 = PM({ color: base.clone().lerp(lin(0xffffff), 0.45), map: ft, bumpMap: ft, bumpScale: 0.004, side: THREE.DoubleSide, metalness: 0.1, roughness: 0.5, sheen: 0.6, fxf: { sss: 1 } }); // 風切り羽
    const FT20 = PM({ color: base.clone().multiplyScalar(0.9).lerp(glow, 0.2), map: ft, bumpMap: ft, bumpScale: 0.004, side: THREE.DoubleSide, metalness: 0.15, roughness: 0.5, emissive: glow, emissiveIntensity: 0.12, fxf: { sss: 1 } }); // 雨おおい羽
    const FT = FT0, FT2 = FT20;
    const RN = new THREE.MeshBasicMaterial({ color: glow.clone().multiplyScalar(1.4), map: tex("rune", 3, 1), transparent: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false }); // 魔法陣
    // 目: ぬれたつやのある玉に、虹彩とひとみと光の点。暗い所では虹彩が光る
    const eyeC = glow.clone().lerp(lin(0xffffff), 0.3);
    const EY = [0, 1].map((k) => PM({ color: eyeC, map: eyeTex(k), emissive: eyeC, emissiveMap: eyeTex(k), emissiveIntensity: 1.1, roughness: 0.06, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.4 }));
    const halos = {};
    const root = new THREE.Group(), anim = [];
    // 飛び方の状態: t=時刻 ph=羽ばたきの位相 amp=羽ばたきの強さ climb=上昇(+)下降(-) turn=旋回 fold=翼のたたみ
    // heads=頭(相手のほうを向く) lookY/lookP=向く角度 atk=攻撃の構え(0〜1) k=全体の倍率
    const S = { t: 0, ph: 0.9, amp: 0.8, climb: 0, turn: 0, fold: 0, w: 3, lift: 0.03, heads: [], lookY: 0, lookP: 0, atk: 0, k: 1 };
    const head = (g) => (S.heads.push(g), g);
    // ---- 部品を置く道具 ----
    const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx, parent = root) => {
      const o = new THREE.Mesh(geo, mat);
      o.position.set(x, y, z);
      o.rotation.set(rx, ry, rz);
      o.scale.set(sx, sy, sz);
      o.castShadow = true;
      parent.add(o);
      return o;
    };
    const grp = (par, x = 0, y = 0, z = 0) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      par.add(g);
      return g;
    };
    // 向き d(形の +x)と、上 u(形の +y)で置く
    const bas = (p, d, u, sx = 1, sy = sx, sz = sx) => {
      const X = V(d[0], d[1], d[2]).normalize(), Z = V().crossVectors(X, V(u[0], u[1], u[2]));
      if (Z.lengthSq() < 1e-8) Z.crossVectors(X, Math.abs(X.y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0));
      Z.normalize();
      const Y = V().crossVectors(Z, X);
      return new THREE.Matrix4().makeBasis(X.multiplyScalar(sx), Y.multiplyScalar(sy), Z.multiplyScalar(sz)).setPosition(p[0], p[1], p[2]);
    };
    const put = (geo, mat, p, d, u, sx = 1, sy = sx, sz = sx, parent = root) => {
      const o = new THREE.Mesh(geo, mat);
      bas(p, d, u, sx, sy, sz).decompose(o.position, o.quaternion, o.scale);
      parent.add(o);
      return o;
    };
    const gput = (par, p, d, u, s = 1) => {
      const g = new THREE.Group();
      bas(p, d, u, s).decompose(g.position, g.quaternion, g.scale);
      par.add(g);
      return g;
    };
    const mirror = (par, f) => {
      for (const sg of [1, -1]) {
        const g = grp(par);
        g.scale.z = sg;
        f(g, sg);
      }
    };
    const halo = (par, x, y, z, s, op = 0.6) => {
      const sp = new THREE.Sprite(halos[op] || (halos[op] = new THREE.SpriteMaterial({ map: glowTex(), color: glow, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: op })));
      sp.position.set(x, y, z);
      sp.scale.set(s, s, 1);
      par.add(sp);
      return sp;
    };
    const tab = (a, u) => {
      const f = Math.max(0, Math.min(1, u)) * (a.length - 1), i = Math.min(a.length - 2, Math.floor(f));
      return a[i] + (a[i + 1] - a[i]) * (f - i);
    };
    // 胴の表面: x での中心の高さと半径
    const atX = (P, R, x) => {
      let i = 0;
      while (i < P.length - 2 && (P[i + 1][0] - x) * (P[i + 1][0] - P[0][0]) < 0) i++;
      const f = Math.max(0, Math.min(1, (x - P[i][0]) / (P[i + 1][0] - P[i][0])));
      return [P[i][1] + (P[i + 1][1] - P[i][1]) * f, R[i] + (R[i + 1] - R[i]) * f];
    };
    // ---- 基本の形 ----
    const sph = G("sph", () => new THREE.SphereGeometry(1, 28, 18));
    const hemi = G("hemi", () => new THREE.SphereGeometry(1, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2));
    const cylG = G("cyl", () => new THREE.CylinderGeometry(1, 1, 1, 24));
    const boxG = G("box", () => new THREE.BoxGeometry(1, 1, 1));
    const tor = (ratio, arc = 6.2832) => G(`tor:${ratio}:${arc.toFixed(2)}`, () => new THREE.TorusGeometry(1, ratio, 12, 48, arc));
    const tooth = G("tooth", () => {
      const g = new THREE.ConeGeometry(1, 1, 8);
      g.rotateZ(-Math.PI / 2);
      g.translate(0.5, 0, 0);
      return g;
    });
    const sw = (P, R, o, tag = "") => G("sw:" + tag + JSON.stringify([P, typeof R === "function" ? 0 : R, o && Object.assign({}, o, { rf: o.rf ? 1 : 0 })]), () => sweep(P, R, o));
    // 角・爪・とげ: +x へのび、+y へ反る。長さ1・根元の半径 rr
    const hornG = (rr, bend = 0, ridge = 0) =>
      G(`horn:${rr}:${bend}:${ridge}`, () => {
        const P = [];
        for (let i = 0; i <= 5; i++) {
          const a = (bend * i) / 5;
          P.push(Math.abs(bend) < 0.01 ? [i / 5, 0, 0] : [Math.sin(a) / bend, (1 - Math.cos(a)) / bend, 0]);
        }
        return sweep(P, (u) => rr * Math.pow(1 - u, 0.85) * (1 + ridge * Math.sin(u * 60)) + 0.003, { nv: 12, nu: ridge ? 50 : 16 });
      });
    // 押し出した板(ふちは丸める): 刃・盾・ひれ・機械の翼
    const ext = (key, pts, depth, bev, smooth = 0) =>
      G("ext:" + key, () => {
        let v = pts.map((p) => new THREE.Vector2(p[0], p[1]));
        if (smooth) v = new THREE.SplineCurve(v.concat([v[0]])).getPoints(smooth).slice(0, -1);
        const g = new THREE.ExtrudeGeometry(new THREE.Shape(v), { depth, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: 3, curveSegments: 8 });
        g.translate(0, 0, -depth / 2);
        return g;
      });
    // 羽1枚: +x へのび、幅は z、表は +y。軸のところが少し盛り上がり、先は下へ反る
    const featherG = G("feather", () => {
      const nu = 12, nv = 4, pos = [], uv = [], idx = [];
      for (let i = 0; i <= nu; i++) {
        const s = i / nu, w = 0.11 * Math.pow(Math.sin(Math.PI * Math.pow(s, 0.62)), 0.55) + 0.004;
        for (let j = 0; j <= nv; j++) {
          const q = (j / nv) * 2 - 1;
          pos.push(s, -0.08 * s * s + 0.3 * w * (1 - q * q), q * w);
          uv.push(j / nv, s);
        }
      }
      for (let i = 0; i < nu; i++)
        for (let j = 0; j < nv; j++) {
          const a = i * (nv + 1) + j, b = a + nv + 1;
          idx.push(a, a + 1, b, b, a + 1, b + 1);
        }
      return geoOf(pos, null, uv, idx);
    });
    // 毛のふさ
    const tuftG = G("tuft", () => sweep([[0, 0, 0], [0.3, 0.05, 0], [0.7, 0.05, 0], [1, -0.03, 0]], [0.1, 0.13, 0.08, 0.004], { nv: 8, ez: 0.6 }));
    // 六角の結晶(両端がとがる)。中心が原点・長さ1(y)
    const gemG = G("gem", () => {
      const c = new THREE.CylinderGeometry(1, 1, 0.5, 6, 1, true).toNonIndexed(), t = new THREE.ConeGeometry(1, 0.25, 6, 1, true).toNonIndexed();
      c.computeVertexNormals();
      t.computeVertexNormals();
      return merge([[c, new THREE.Matrix4()], [t, new THREE.Matrix4().makeTranslation(0, 0.375, 0)], [t, new THREE.Matrix4().makeRotationX(Math.PI).setPosition(0, -0.375, 0)]]);
    });
    // 平たい輪(水平)。模様は1周に巻く
    const annulus = (r0) =>
      G("ann:" + r0, () => {
        const n = 64, pos = [], uv = [], idx = [];
        for (let i = 0; i <= n; i++) {
          const a = (i / n) * 6.2832;
          pos.push(Math.cos(a) * r0, 0, Math.sin(a) * r0, Math.cos(a), 0, Math.sin(a));
          uv.push(i / n, 0, i / n, 1);
          if (i < n) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
        }
        return geoOf(pos, null, uv, idx);
      });
    // ごつごつした岩(球をでこぼこにする)
    const boulder = (sd) =>
      G("bd:" + sd, () => {
        const g = new THREE.IcosahedronGeometry(1, 10), p = g.attributes.position, nr = g.attributes.normal;
        const f = (d, o) => {
          const n = Math.sin(d.x * 3.1 + sd) * Math.sin(d.y * 2.7 + sd * 1.7) * Math.sin(d.z * 3.3 + sd * 0.6) * 0.22 + Math.sin(d.x * 6.3 + d.y * 5.1 + sd * 2) * Math.sin(d.z * 7.1 - d.y * 4.3 + sd) * 0.08 + Math.sin(d.x * 13 + sd) * Math.sin(d.y * 12 - sd) * Math.sin(d.z * 14) * 0.03;
          return o.copy(d).multiplyScalar(1 + n);
        };
        const d = V(), t1 = V(), t2 = V(), a = V(), b = V(), c = V(), q = V();
        for (let i = 0; i < p.count; i++) {
          d.fromBufferAttribute(p, i).normalize();
          t1.crossVectors(d, Math.abs(d.y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0)).normalize();
          t2.crossVectors(d, t1);
          f(d, a);
          f(q.copy(d).addScaledVector(t1, 0.02).normalize(), b);
          f(q.copy(d).addScaledVector(t2, 0.02).normalize(), c);
          b.sub(a);
          c.sub(a);
          q.crossVectors(b, c).normalize();
          if (q.dot(d) < 0) q.negate();
          p.setXYZ(i, a.x, a.y, a.z);
          nr.setXYZ(i, q.x, q.y, q.z);
        }
        return g;
      });
    // 胴をおおう羽・毛: 胴の表面にそって、後ろ向きに少し立てて並べる
    const coat = (key, geo, P, R, ez, rows, per, len, tilt, wid = 1, u0 = 0, u1 = 1, arc = Math.PI, a0 = 0) =>
      G("coat:" + key, () => {
        const parts = [], xs = P.map((p) => p[0]), ys = P.map((p) => p[1]);
        for (let i = 0; i < rows; i++) {
          const u = u0 + ((u1 - u0) * i) / Math.max(1, rows - 1), x = tab(xs, u), cy = tab(ys, u), r = tab(R, u);
          for (let j = 0; j < per; j++) {
            const a = a0 + ((j + (i % 2) * 0.5 + 0.25) / per) * 2 * arc - arc, l = len * (0.8 + 0.4 * hash(i * 31 + j * 7 + 1));
            parts.push([geo, bas([x, cy + r * Math.cos(a) * 0.97, r * ez * Math.sin(a) * 0.97], [-1, tilt * Math.cos(a), tilt * Math.sin(a)], [0, Math.cos(a), Math.sin(a)], l, l, l * wid)]);
          }
        }
        return merge(parts);
      });
    const xt = (par, mat, p, d, l, r, rz = r) => put(gemG, mat, p, [d[1], -d[0], 0], d, r, l, rz, par);
    // 光る目: くぼみ・光る玉・たて長のひとみ・にじむ光
    const eye = (par, x, y, z, r, slit = true) => {
      for (const sg of [-1, 1]) {
        add(sph, BK, x - r * 0.2, y, sg * (z - r * 0.55), 0, 0, 0, r * 1.5, r * 1.3, r * 0.7, par);
        // 玉の上の極(ひとみ)を、外・少し前・少し上へ向ける
        put(sph, EY[slit ? 1 : 0], [x, y, sg * (z - r * 0.1)], [1, 0, -sg * 0.3], [0.3, 0.14, sg], r * 1.2, r * 0.8, r * 1.05, par);
        halo(par, x, y, sg * (z + r), r * 5, 0.3);
      }
    };
    const claws = (par, p, d, u, len, n = 3, spread = 0.5, mat = M3) => {
      const ax = V(u[0], u[1], u[2]).normalize();
      for (let i = 0; i < n; i++) {
        const D = V(d[0], d[1], d[2]).applyAxisAngle(ax, (i - (n - 1) / 2) * spread);
        put(hornG(0.2, -1.0), mat, p, [D.x, D.y, D.z], u, len, len, len, par);
      }
    };
    const limb = (par, hip, P, R, mat = M1, o) => {
      const g = grp(par, hip[0], hip[1], hip[2]);
      add(sw(P, R, o || { nv: 16 }), mat, 0, 0, 0, 0, 0, 0, 1, 1, 1, g);
      return g;
    };
    // 節でつないだ管(首・尾・長い胴)。節ごとに少しずつ曲がり、波が根元から先へ伝わる。上昇・旋回には遅れてついてくる
    const chain = (par, x, y, n, len, rk, mat, o = {}) => {
      const dir = o.dir || -1, ey = o.ey || 1, ez = o.ez || 1, js = [];
      const R = (k) => (typeof rk === "function" ? rk(k) : rk[0] + (rk[1] - rk[0]) * (k / n));
      let p = par;
      for (let k = 0; k < n; k++) {
        const j = grp(p, k ? dir * len : x, k ? 0 : y, 0), ra = R(k), rb = R(k + 1), q = Math.round((rb / ra) * 20) / 20;
        add(G(`seg:${dir}:${q}`, () => {
          const g = new THREE.CylinderGeometry(q, 1, 1, 20, 1, true);
          g.rotateZ(dir > 0 ? -Math.PI / 2 : Math.PI / 2);
          g.translate(dir * 0.5, 0, 0);
          return g;
        }), mat, 0, 0, 0, 0, 0, 0, len, ra * ey, ra * ez, j);
        add(sph, mat, 0, 0, 0, 0, 0, 0, ra, ra * ey, ra * ez, j);
        if (o.each) o.each(j, k, ra, rb);
        js.push(j);
        p = j;
      }
      const tip = grp(p, dir * len, 0, 0);
      add(sph, mat, 0, 0, 0, 0, 0, 0, R(n), R(n) * ey, R(n) * ez, tip);
      const bz = o.bz || (() => 0), w = o.w || 2.4, pz = o.pz == null ? 0.6 : o.pz, az = o.az == null ? 0.1 : o.az, ay = o.ay == null ? 0.1 : o.ay, lag = o.lag == null ? 0.05 : o.lag, ph0 = o.ph || 0;
      anim.push(() => {
        for (let k = 0; k < n; k++) {
          const g = o.gain ? o.gain(k / n) : 0.4 + k / n;
          js[k].rotation.z = bz(k) + Math.sin(S.t * w - k * pz + ph0) * az * g - dir * S.climb * lag;
          js[k].rotation.y = Math.sin(S.t * w * 0.73 - k * pz + 1 + ph0) * ay * g + S.turn * lag;
        }
        // 長い胴は、波の分だけ根元を逆へ向けて、全体の向きがぶれないようにする
        if (o.level) ((js[0].rotation.z += (az * Math.cos(S.t * w + ph0 + pz / 2)) / (2 * Math.sin(pz / 2))), (js[0].rotation.y += (ay * Math.cos(S.t * w * 0.73 + 1 + ph0 + pz / 2)) / (2 * Math.sin(pz / 2))));
      });
      return { js, tip };
    };
    // 羽ばたき: 肩で大きく上下し、手首から先は遅れてしなる。下降中は小さくたたんで滑空する
    const flap = (sh, hd, o) =>
      anim.push(() => {
        const ph = S.ph + (o.ph || 0), a = S.amp * (o.amp || 1);
        sh.rotation.x = -((o.dih == null ? 0.25 : o.dih) + S.fold * 0.25 + Math.sin(ph) * 0.6 * a);
        sh.rotation.y = Math.cos(ph) * 0.14 * a - S.fold * 0.25;
        sh.rotation.z = Math.cos(ph) * 0.16 * a;
        hd.rotation.x = Math.sin(ph - 1.1) * 0.55 * a - S.fold * 0.5;
      });
    // 膜の翼: 肩→ひじ→手首の腕と、手首から開く4本の指。大きさ1で作って L 倍する
    const batWing = (par, x, y, z, L, o = {}) => {
      const E = [-0.1, 0.07, 0.34], W = [0.16, 0.1, 0.6], F = [[0.12, 0.04, 1.3], [-0.36, 0, 1.1], [-0.66, -0.02, 0.76], [-0.74, -0.02, 0.34]], Bp = [-0.62, -0.06, 0.02];
      // 手首から先は、いちばん内側の指を軸に折れる(内側の膜とすき間ができない)
      const q = new THREE.Quaternion().setFromUnitVectors(V(1, 0, 0), V(F[3][0] - W[0], F[3][1] - W[1], F[3][2] - W[2]).normalize()), qi = q.clone().invert();
      const loc = (p) => V(p[0] - W[0], p[1] - W[1], p[2] - W[2]).applyQuaternion(qi).toArray();
      const gIn = G("bw:in", () => membrane([0, 0, 0], [W, F[3], Bp], [0, 0.3], 0.05));
      const gOut = G("bw:out", () => membrane([0, 0, 0], F.map(loc), 0.34, 0.06));
      const bIn = G("bw:bi", () => merge([[sweep([[0, 0, 0], E, W], [0.04, 0.03, 0.026], { nv: 12 }), new THREE.Matrix4()], [sph, new THREE.Matrix4().makeScale(0.036, 0.036, 0.036).setPosition(E[0], E[1], E[2])], [sph, new THREE.Matrix4().makeScale(0.034, 0.034, 0.034).setPosition(W[0], W[1], W[2])], [sweep([W, [(W[0] + F[3][0]) / 2, 0.06, (W[2] + F[3][2]) / 2 + 0.02], F[3]], [0.016, 0.012, 0.004], { nv: 8 }), new THREE.Matrix4()]]));
      const bOut = G("bw:bo", () => merge(F.slice(0, 3).map((f) => {
        const l = loc(f);
        return [sweep([[0, 0, 0], [l[0] * 0.5, l[1] * 0.5 + 0.035, l[2] * 0.5], l], [0.018, 0.013, 0.004], { nv: 8 }), new THREE.Matrix4()];
      })));
      mirror(par, (g) => {
        g.position.set(x, y, z);
        g.scale.multiplyScalar(L);
        g.userData.nb = true;
        const sh = grp(g);
        add(gIn, WG, 0, 0, 0, 0, 0, 0, 1, 1, 1, sh);
        add(bIn, M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, sh);
        put(hornG(0.2, 0.8), M3, W, [0.6, 0.8, 0.1], [-1, 0, 0], 0.14, 0.14, 0.14, sh); // 手首の爪
        const h0 = grp(sh, W[0], W[1], W[2]);
        h0.quaternion.copy(q);
        const hd = grp(h0);
        add(gOut, WG, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
        add(bOut, M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
        flap(sh, hd, o);
      });
    };
    // 羽の翼: 風切り羽(手に初列・腕に次列)の上に、雨おおい羽を2段かさねる
    const featherWing = (par, x, y, z, L, o = {}) => {
      const FT = o.ft || FT0, FT2 = o.ft2 || FT20; // o.ft・o.ft2: 羽の材質を替える(炎の羽など)
      const E = [-0.06, 0.05, 0.3], W = [0.1, 0.07, 0.58], Tp = [0.0, 0.03, 0.9];
      const row = (key, A, B, n, len, dy, d0, d1, wid) =>
        G("fw:" + key, () => {
          const parts = [];
          for (let i = 0; i < n; i++) {
            const t = i / (n - 1), l = len * (0.85 + 0.3 * Math.sin(Math.PI * (0.25 + t * 0.6)));
            parts.push([featherG, bas([A[0] + (B[0] - A[0]) * t - 0.01, A[1] + (B[1] - A[1]) * t + dy + i * 0.0015, A[2] + (B[2] - A[2]) * t], [d0[0] + (d1[0] - d0[0]) * t, -0.04, d0[1] + (d1[1] - d0[1]) * t], [0.12, 1, -0.2], l, l, l * wid)]);
          }
          return merge(parts);
        });
      const armG = G("fw:arm", () => merge([[sweep([[0, 0, 0], E, W], [0.06, 0.05, 0.04], { nv: 12 }), new THREE.Matrix4()], [sph, new THREE.Matrix4().makeScale(0.07, 0.06, 0.07)]]));
      const handG = G("fw:hand", () => sweep([[0, 0, 0], [Tp[0] - W[0], Tp[1] - W[1], Tp[2] - W[2]]], [0.04, 0.012], { nv: 10 }));
      const H = [Tp[0] - W[0], Tp[1] - W[1], Tp[2] - W[2]];
      mirror(par, (g) => {
        g.position.set(x, y, z);
        g.scale.multiplyScalar(L);
        g.userData.nb = true;
        const sh = grp(g);
        add(armG, M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, sh);
        add(row("sec", [-0.02, 0, 0.04], W, 10, 0.5, -0.012, [-1, 0.1], [-1, 0.32], 1.25), FT, 0, 0, 0, 0, 0, 0, 1, 1, 1, sh);
        add(row("sc1", [-0.02, 0, 0.04], W, 11, 0.27, 0.008, [-1, 0.1], [-1, 0.3], 1.5), FT2, 0, 0, 0, 0, 0, 0, 1, 1, 1, sh);
        add(row("sc2", [-0.01, 0, 0.05], W, 12, 0.15, 0.024, [-1, 0.1], [-1, 0.3], 1.7), FT, 0, 0, 0, 0, 0, 0, 1, 1, 1, sh);
        const hd = grp(sh, W[0], W[1], W[2]);
        add(handG, M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
        add(row("pri", [0, 0, 0], H, 10, 0.62, -0.012, [-1, 0.42], [-0.05, 1], 1.1), FT, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
        add(row("pc1", [0, 0, 0], H, 9, 0.3, 0.008, [-1, 0.42], [-0.15, 1], 1.4), FT2, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
        add(row("pc2", [0, 0, 0], H, 9, 0.16, 0.022, [-1, 0.42], [-0.2, 1], 1.6), FT, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
        flap(sh, hd, o);
      });
    };
    // ひれ(骨のあいだに膜)。根元が原点、+x へ開く扇(x–z の面)
    const fin = (par, p, d, u, len, n, spread, mat = WG) => {
      const tips = [];
      for (let i = 0; i < n; i++) {
        const a = (i / (n - 1) - 0.5) * spread, l = 1 - 0.3 * Math.abs(i / (n - 1) - 0.5) * 2;
        tips.push([Math.cos(a) * l, 0, Math.sin(a) * l]);
      }
      const g = gput(par, p, d, u, len);
      add(G(`fin:${n}:${spread}`, () => membrane([0, 0, 0], tips, 0.3, 0.03)), mat, 0, 0, 0, 0, 0, 0, 1, 1, 1, g);
      add(G(`finb:${n}:${spread}`, () => merge(tips.map((t) => [sweep([[0, 0, 0], t], [0.022, 0.004], { nv: 6, nu: 4 }), new THREE.Matrix4()]))), M3, 0, 0, 0, 0, 0, 0, 1, 1, 1, g);
      g.userData.nb = true;
      return g;
    };
    // 竜・海蛇の頭: 長い鼻面・まゆ・歯のならんだ上下のあご(下あごは開く)・角
    const rhead = (par, horns) => {
      const h = grp(par);
      add(sw([[-0.06, 0, 0], [0.05, 0.022, 0], [0.16, 0.016, 0], [0.27, -0.004, 0], [0.335, -0.014, 0]], [0.04, 0.075, 0.062, 0.044, 0.02], { ez: 0.95, ey: 0.82, nv: 22 }), M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, h);
      for (let k = 0; k < 5; k++) add(hemi, M2, 0.06 + k * 0.055, 0.074 - k * 0.0135, 0, 0, 0, -0.22, 0.042 - k * 0.005, 0.016, 0.034 - k * 0.004, h); // 鼻すじの板
      mirror(h, (g) => {
        add(sw([[0.02, 0.05, 0.04], [0.1, 0.07, 0.056], [0.18, 0.04, 0.045]], [0.012, 0.022, 0.006], { nv: 10 }), M2, 0, 0, 0, 0, 0, 0, 1, 1, 1, g); // まゆ
        add(sph, BK, 0.318, -0.002, 0.013, 0, 0, 0, 0.007, 0.005, 0.005, g);
        if (horns) {
          put(hornG(0.085, 0.7, 0.1), M3, [-0.01, 0.05, 0.045], [-0.85, 0.42, 0.32], [0, 1, 0], 0.4, 0.4, 0.4, g);
          put(hornG(0.09, -0.6, 0.1), M3, [-0.02, 0.0, 0.058], [-0.9, 0.05, 0.5], [0, 1, 0], 0.22, 0.22, 0.22, g);
          for (let k = 0; k < 3; k++) put(hornG(0.16, 0.3), M2, [0.0, -0.03 + k * 0.02, 0.058], [-0.8, -0.35 + k * 0.3, 0.55], [0, 1, 0], 0.13 - k * 0.02, 0.13, 0.07, g);
        } else for (let k = 0; k < 3; k++) fin(g, [0.0, 0.02 - k * 0.03, 0.055], [-0.75, 0.3 - k * 0.3, 0.6], [0.6, 0, 0.8], 0.2 - k * 0.03, 4, 0.9); // えらのひれ
      });
      eye(h, 0.105, 0.03, 0.057, 0.018);
      add(G("rh:tu", () => {
        const parts = [];
        for (let k = 0; k < 9; k++) for (const sg of [-1, 1]) parts.push([tooth, bas([0.13 + k * 0.024, -0.022 - k * 0.002, sg * (0.042 - k * 0.003)], [0.12, -1, 0], [0, 0, 1], k === 7 ? 0.045 : 0.02 + (k % 2) * 0.007, 0.007, 0.007)]);
        return merge(parts);
      }), M3, 0, 0, 0, 0, 0, 0, 1, 1, 1, h);
      const jaw = grp(h, 0, -0.036, 0);
      add(sw([[0, 0, 0], [0.1, -0.02, 0], [0.2, -0.018, 0], [0.3, 0.0, 0]], [0.034, 0.04, 0.03, 0.012], { ey: 0.6, ez: 0.95, nv: 16 }), M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, jaw);
      add(G("rh:tl", () => {
        const parts = [];
        for (let k = 0; k < 8; k++) for (const sg of [-1, 1]) parts.push([tooth, bas([0.11 + k * 0.024, 0.0, sg * (0.035 - k * 0.003)], [0.1, 1, 0], [0, 0, 1], k === 7 ? 0.032 : 0.017 + (k % 2) * 0.006, 0.006, 0.006)]);
        return merge(parts);
      }), M3, 0, 0, 0, 0, 0, 0, 1, 1, 1, jaw);
      add(sph, GL, 0.1, 0.0, 0, 0, 0, 0, 0.07, 0.007, 0.02, jaw); // 口の中の光
      mirror(jaw, (g) => put(hornG(0.18, 0.5), M3, [0.07, -0.03, 0.02], [-0.6, -0.8, 0.25], [-1, 0, 0], 0.07, 0.07, 0.07, g));
      if (horns) put(hornG(0.22, 0.5), M3, [0.29, 0.02, 0], [0.3, 1, 0], [-1, 0, 0], 0.06, 0.06, 0.04, h);
      anim.push(() => (jaw.rotation.z = -0.14 - Math.max(0, Math.sin(S.t * 1.3 + 1)) ** 3 * 0.32));
      return h;
    };
    // ふちがぎざぎざの衣(すそがなびく)
    const robe = (par, mat, y0, h, r0, r1, back, folds, taper = 0) => {
      const sh = sheet(32, 12, (u, v, t, out) => {
        const a = u * 6.2832, w = Math.pow(v, 0.8), r = (r0 + (r1 - r0) * w) * (1 + 0.11 * v * Math.sin(a * folds + Math.sin(t * 2.2 + v * 3) * 1.1)) * (1 - taper * v * v);
        out[0] = Math.cos(a) * r * 0.85 - v * v * back + Math.sin(t * 1.9 - v * 3) * 0.03 * v * v;
        out[1] = y0 - v * h + 0.05 * v ** 4 * Math.sin(a * 9 + 1);
        out[2] = Math.sin(a) * r + Math.sin(t * 2.4 - v * 3.5) * 0.05 * v * v;
      }, true);
      const me = add(sh.g, mat, 0, 0, 0, 0, 0, 0, 1, 1, 1, par);
      anim.push(() => sh.upd(S.t));
      return me;
    };
    // ---- 歯車・チェーン・クランク(スプロケット系の部品) ----
    // 歯車の板: 外の半径1・厚み dp(z)。spokes 本の腕のあいだを抜く(チェーンリング)。0 なら真ん中に軸の穴
    const gearG = (n, dp, spokes = 0) =>
      G(`gear:${n}:${dp}:${spokes}`, () => {
        const sh = new THREE.Shape(), st = 6.2832 / n, ri = 0.86;
        for (let i = 0; i < n; i++) {
          const a = i * st, P = [[a, ri], [a + st * 0.22, ri], [a + st * 0.34, 1], [a + st * 0.66, 1], [a + st * 0.78, ri]];
          P.forEach(([b, r], k) => (i || k ? sh.lineTo(Math.cos(b) * r, Math.sin(b) * r) : sh.moveTo(Math.cos(b) * r, Math.sin(b) * r)));
        }
        if (spokes)
          for (let k = 0; k < spokes; k++) {
            const a0 = (k / spokes) * 6.2832 + 0.16, a1 = ((k + 1) / spokes) * 6.2832 - 0.16, h = new THREE.Path();
            h.absarc(0, 0, ri - 0.13, a0, a1, false);
            h.absarc(0, 0, 0.3, a1 - 0.12, a0 + 0.12, true);
            sh.holes.push(h);
          }
        else {
          const h = new THREE.Path();
          h.absarc(0, 0, 0.2, 0, 6.2832, true);
          sh.holes.push(h);
        }
        const g = new THREE.ExtrudeGeometry(sh, { depth: dp, bevelEnabled: true, bevelThickness: dp * 0.35, bevelSize: 0.02, bevelSegments: 2, curveSegments: 10 });
        g.translate(0, 0, -dp / 2);
        return g;
      });
    // 面の向き n(歯車の軸)で置く入れ物。中の歯車は spd の速さで回る
    const spins = [];
    const gearAt = (par, p, n, r, geo, mat, spd = 0, th = 1) => {
      const N = V(n[0], n[1], n[2]).normalize(), D = V().crossVectors(Math.abs(N.y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0), N).normalize(), U = V().crossVectors(N, D);
      const g = gput(par, p, D.toArray(), U.toArray(), r);
      const me = add(geo, mat, 0, 0, 0, 0, 0, 0, 1, 1, th, g);
      if (spd) spins.push([me, spd]);
      return g;
    };
    anim.push(() => {
      for (const [o, w] of spins) o.rotation.z = S.t * w;
    });
    // チェーン: 点の列にそって輪をならべる(となりの輪は90度ねじる)。r は輪の太さの目安
    const chainG = (key, P, r, closed) =>
      G("chain:" + key, () => {
        const cur = new THREE.CatmullRomCurve3(P.map((p) => V(p[0], p[1], p[2])), !!closed), link = tor(0.3), parts = [];
        const n = Math.max(2, Math.round(cur.getLength() / (r * 2.4)));
        for (let i = 0; i < n; i++) {
          const u = closed ? i / n : i / (n - 1), p = cur.getPoint(u), t = cur.getTangent(u);
          const sd = V().crossVectors(t, Math.abs(t.y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0)).normalize();
          parts.push([link, bas(p.toArray(), t.toArray(), (i % 2 ? sd : V().crossVectors(sd, t)).toArray(), r * 1.6, r, r)]);
        }
        return merge(parts);
      });
    // クランクの腕(根元が原点・長さ1で +x へ。先にペダルの軸の穴)
    const crankG = G("crank", () => {
      const sh = new THREE.Shape();
      sh.moveTo(0, -0.17);
      sh.quadraticCurveTo(0.5, -0.1, 0.96, -0.09);
      sh.absarc(1, 0, 0.09, -Math.PI / 2, Math.PI / 2, false);
      sh.quadraticCurveTo(0.5, 0.1, 0, 0.17);
      sh.absarc(0, 0, 0.17, Math.PI / 2, Math.PI * 1.5, false);
      const h = new THREE.Path();
      h.absarc(1, 0, 0.04, 0, 6.2832, true);
      sh.holes.push(h);
      const g = new THREE.ExtrudeGeometry(sh, { depth: 0.08, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.025, bevelSegments: 2, curveSegments: 10 });
      g.translate(0, 0, -0.04);
      return g;
    });
    const planeG = G("plane", () => new THREE.PlaneGeometry(1, 1));
    const CL = () => PM({ color: bright, map: tex("cloth", 4, 1), bumpMap: tex("cloth", 4, 1), bumpScale: 0.004, side: THREE.DoubleSide, roughness: 0.7, metalness: 0.05, sheen: 1, sheenColor: glow, emissive: glow, emissiveIntensity: 1.6, emissiveMap: tex("clothE", 4, 1) });

    // ---- 高レベル・伝説の部品 ----
    // 帯(山道・リボン): f(u) が [中心, 幅の向き] を返す。n 区切り・幅 w。両面の材質で使う
    const ribbon = (key, f, n, w) =>
      G("rib:" + key, () => {
        const pos = [], uv = [], idx = [];
        for (let i = 0; i <= n; i++) {
          const [c, d] = f(i / n);
          for (const sg of [-1, 1]) pos.push(c[0] + d[0] * sg * w * 0.5, c[1] + d[1] * sg * w * 0.5, c[2] + d[2] * sg * w * 0.5);
          uv.push(0, (i / n) * 8, 1, (i / n) * 8);
          if (i < n) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
        }
        return geoOf(pos, null, uv, idx);
      });
    // 点 a から b へのびる細い棒(merge 用の [形, 行列])
    const rod = (a, b, r) => {
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      return [cylG, bas(a, [-d[1], d[0], 0.0001], d, r, Math.hypot(d[0], d[1], d[2]), r).multiply(new THREE.Matrix4().makeTranslation(0, 0.5, 0))];
    };
    // 自転車の車輪: 半径1・面は x–y(軸は z)。リム2重・ハブ・左右に振り分けたスポーク n 本
    const wheelG = (n) =>
      G("whl:" + n, () => {
        const parts = [[tor(0.045), new THREE.Matrix4()], [tor(0.03), new THREE.Matrix4().makeScale(0.9, 0.9, 0.9)], [cylG, new THREE.Matrix4().makeRotationX(Math.PI / 2).multiply(new THREE.Matrix4().makeScale(0.07, 0.16, 0.07))]];
        for (let k = 0; k < n; k++) {
          const a = (k / n) * 6.2832, sg = k % 2 ? 1 : -1;
          parts.push(rod([Math.cos(a) * 0.06, Math.sin(a) * 0.06, sg * 0.06], [Math.cos(a + sg * 0.3) * 0.9, Math.sin(a + sg * 0.3) * 0.9, 0], 0.009));
        }
        return merge(parts);
      });
    // 稲妻(ぎざぎざの細い光): +x へ長さ len
    const boltG = (k, len) =>
      G("zb:" + k + ":" + len, () => {
        const P = [[0, 0, 0]];
        for (let i = 1; i <= 7; i++) P.push([(i * len) / 7, (hash(k * 50 + i) - 0.5) * len * 0.26, (hash(k * 50 + i + 20) - 0.5) * len * 0.26]);
        return merge(P.slice(0, -1).map((p, i) => rod(p, P[i + 1], 0.006)));
      });
    // 色を指定した光のにじみ(テールライトの赤・ヘッドライトの白など)
    const glowC = (par, x, y, z, s, col, op = 0.7) => {
      const key = "c:" + col.getHexString() + ":" + op;
      const sp = new THREE.Sprite(halos[key] || (halos[key] = new THREE.SpriteMaterial({ map: glowTex(), color: col, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: op })));
      sp.position.set(x, y, z);
      sp.scale.set(s, s, 1);
      par.add(sp);
      return sp;
    };
    // 光る材質(色を直接)。add: 重ねるほど明るくなる
    const LT = (hex, k = 1.5, o = {}) => new THREE.MeshBasicMaterial(Object.assign({ color: lin(hex).multiplyScalar(k) }, o));
    const ADD = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide };

    const BUILD = {
      dragon() {
        S.w = 5.2;
        S.lift = 0.07;
        const BP = [[-0.42, 0.5, 0], [-0.24, 0.52, 0], [0, 0.54, 0], [0.2, 0.56, 0], [0.35, 0.6, 0]], BR = [0.075, 0.13, 0.17, 0.16, 0.1];
        add(sw(BP, BR, { ez: 0.85, nv: 28 }), M1, 0, 0, 0);
        add(sw(BP.map((p) => [p[0], p[1] - 0.035, 0]), BR.map((r) => r * 0.86), { ez: 0.72, nv: 24, nu: 60, rf: (u) => 1 + 0.07 * Math.abs(Math.sin(u * 34)) }, "dbelly"), M4, 0, 0, 0); // 腹の板
        // 背の鎧(4段)・背びれのとげ・わき腹の光る線
        for (let k = 0; k < 4; k++) {
          const x = 0.22 - k * 0.125, [cy, r] = atX(BP, BR, x);
          add(hemi, M2, x, cy + r * 0.8, 0, 0, 0, 0.2, 0.1, 0.06, 0.1 - k * 0.008);
        }
        add(G("dspine", () => {
          const parts = [];
          for (let k = 0; k < 9; k++) {
            const x = 0.3 - k * 0.085, [cy, r] = atX(BP, BR, x), l = 0.1 + 0.06 * Math.sin((k / 8) * Math.PI);
            parts.push([hornG(0.25, 0.5), bas([x, cy + r * 0.95, 0], [-0.45, 1, 0], [-1, 0, 0], l, l, l * 0.45)]);
          }
          return merge(parts);
        }), M3, 0, 0, 0);
        mirror(root, (g, sg) => {
          add(sw(BP.map((p, i) => [p[0], p[1] + 0.02, BR[i] * 0.85 * 0.99]), [0.002, 0.008, 0.009, 0.008, 0.002], { nv: 8 }), GL, 0, 0, 0, 0, 0, 0, 1, 1, 1, g);
          // 前あし・後ろあし(飛んでいるので後ろへたたむ)
          const fl = limb(g, [0.2, 0.5, 0.11], [[0, 0, 0], [-0.06, -0.14, 0.03], [0.04, -0.23, 0.025], [0.12, -0.26, 0.02]], [0.07, 0.055, 0.034, 0.03]);
          claws(fl, [0.12, -0.26, 0.02], [0.85, -0.5, 0], [0, 1, 0], 0.08);
          add(sph, M2, -0.05, -0.13, 0.035, 0, 0, 0, 0.04, 0.04, 0.035, fl);
          const hl = limb(g, [-0.26, 0.48, 0.11], [[0, 0, 0], [0.06, -0.15, 0.04], [-0.08, -0.22, 0.035], [-0.2, -0.27, 0.03]], [0.085, 0.06, 0.035, 0.03]);
          claws(hl, [-0.2, -0.27, 0.03], [-0.8, -0.6, 0], [0, 1, 0], 0.08);
          add(sph, M1, 0, 0, 0, 0, 0, 0.3, 0.095, 0.115, 0.06, hl);
          anim.push(() => ((fl.rotation.z = Math.sin(S.t * 1.3 + sg) * 0.08 - S.climb * 0.2), (hl.rotation.z = Math.sin(S.t * 1.1 + sg * 2) * 0.08 + S.climb * 0.15)));
        });
        // 胸の核
        add(sph, GL, 0.385, 0.53, 0, 0, 0, 0, 0.04, 0.05, 0.045);
        add(tor(0.22), M2, 0.39, 0.53, 0, 0, Math.PI / 2, 0, 0.055);
        halo(root, 0.43, 0.53, 0, 0.4, 0.5);
        // 首(S字)と頭
        const nbz = [0.62, 0.3, 0.1, -0.1, -0.25, -0.3];
        const nk = chain(root, 0.33, 0.61, 6, 0.07, [0.1, 0.062], M1, {
          dir: 1, bz: (k) => nbz[k], az: 0.05, ay: 0.06, w: 1.7, pz: 0.5, lag: 0.07,
          each: (j, k, ra) => {
            put(hornG(0.25, 0.5), M3, [0.03, ra * 0.9, 0], [-0.4, 1, 0], [-1, 0, 0], 0.075 - k * 0.004, 0.075, 0.035, j);
            add(sph, M4, 0.035, -ra * 0.35, 0, 0, 0, 0, 0.045, ra * 0.75, ra * 0.7, j);
          },
        });
        const hd = head(grp(nk.tip));
        hd.scale.setScalar(1.15);
        const hh = rhead(hd, true);
        anim.push(() => ((hd.rotation.z = -0.5 + Math.sin(S.t * 1.1) * 0.06 - S.climb * 0.12), (hd.rotation.y = Math.sin(S.t * 0.7) * 0.12 + S.turn * 0.2)));
        // 尾と、先の刃
        const tl = chain(root, -0.4, 0.5, 12, 0.058, [0.078, 0.014], M1, {
          bz: (k) => -0.07 + 0.012 * k, az: 0.09, ay: 0.13, w: 2.2, pz: 0.55, lag: 0.05,
          each: (j, k, ra) => {
            put(hornG(0.25, 0.5), M3, [-0.02, ra * 0.9, 0], [-0.5, 1, 0], [-1, 0, 0], ra * 1.1, ra * 1.1, ra * 0.5, j);
            add(sph, M4, -0.03, -ra * 0.3, 0, 0, 0, 0, 0.035, ra * 0.78, ra * 0.72, j);
          },
        });
        add(ext("dblade", [[0, 0.012], [-0.04, 0.07], [-0.11, 0.055], [-0.24, 0], [-0.11, -0.055], [-0.04, -0.07], [0, -0.012]], 0.004, 0.008), M3, 0, 0, 0, 0, 0, 0, 1, 1, 1, tl.tip);
        add(sph, GL, -0.07, 0, 0, 0, 0, 0, 0.03, 0.02, 0.012, tl.tip);
        batWing(root, 0.1, 0.66, 0.08, gold ? 1.15 : 1.0, { dih: 0.3 });
        if (gold) {
          // エース・シンクロ: 小さい翼がもう1組と、頭の後ろの光の輪
          batWing(root, -0.16, 0.6, 0.07, 0.62, { dih: 0.12, ph: -0.8, amp: 0.7 });
          const ring = grp(hh, -0.1, 0.12, 0);
          ring.rotation.z = 0.3;
          add(tor(0.035), GL, 0, 0, 0, 0, Math.PI / 2, 0, 0.17, 0.17, 0.17, ring);
          const rn = add(annulus(0.72), RN, 0, 0, 0, 0, 0, Math.PI / 2, 0.24, 0.24, 0.24, ring);
          anim.push(() => (rn.rotation.x = S.t * 0.8));
          for (let k = 0; k < 3; k++) xt(hh, GL, [0.0, 0.085 + (k === 1 ? 0.015 : 0), (k - 1) * 0.03], [-0.3, 1, (k - 1) * 0.5], k === 1 ? 0.1 : 0.07, 0.012);
        }
        return { hh, hd, nk, tl, BP, BR }; // 専用の姿が使う部品
      },
      serpent() {
        S.w = 2.6;
        S.lift = 0;
        const n = 22, len = 0.066, rr = (k) => 0.03 + 0.062 * Math.pow(Math.sin(Math.PI * Math.min(1, (k + 3.5) / (n + 5))), 0.8) * (1 - (k / n) ** 3 * 0.75);
        const bd = chain(root, 0.42, 0.6, n, len, rr, M1, {
          ez: 0.82, az: 0.2, ay: 0.13, w: 2.6, pz: 0.52, lag: 0.012, gain: () => 1, level: true,
          each: (j, k, ra) => {
            const h = 0.03 + 0.1 * Math.sin((k / n) * Math.PI) ** 0.7;
            add(sph, M4, -len / 2, -ra * 0.32, 0, 0, 0, 0, len * 0.62, ra * 0.76, ra * 0.62, j); // 腹の板
            if (k % 2 === 0) mirror(j, (g) => (add(sph, GL, -0.02, ra * 0.1, ra * 0.8, 0, 0, 0, 0.009, 0.009, 0.005, g), k % 4 === 0 && halo(g, -0.02, ra * 0.1, ra * 0.86, 0.06, 0.6))); // 体の横の光る点
            // 背びれ(骨と膜)
            put(hornG(0.1, 0.3), M3, [0, ra * 0.9, 0], [-0.55, 1, 0], [-1, 0, 0], h * 1.25, h, h, j);
            add(G("sfin", () => geoOf([0, 0, 0, -1, 0, 0, -0.55, 1, 0, -1.55, 1, 0], null, [0, 0, 1, 0, 0, 1, 1, 1], [0, 1, 2, 2, 1, 3])), WG, 0, ra * 0.9, 0, 0, 0, 0, len, h * 1.05, 1, j).userData.nb = true;
            if (k === 2 || k === 9) {
              // 胸びれ・腹びれ: ゆっくりあおぐ
              mirror(j, (g, sg) => {
                const f = fin(g, [0, -ra * 0.2, ra * 0.7], [-0.55, -0.25, 0.8], [0, 1, 0.3], k === 2 ? 0.34 : 0.2, 5, 1.2);
                const pv = grp(g);
                pv.add(f);
                anim.push(() => (pv.rotation.x = Math.sin(S.t * 2.2 + k) * 0.35 - 0.1));
              });
            }
          },
        });
        bd.tip.userData.nb = true;
        for (const s of [1, -1]) fin(bd.tip, [0, 0, 0], [-1, s * 0.5, 0], [0, 0, 1], 0.26, 5, 1.0); // 尾びれ
        const hd = head(grp(root, 0.42, 0.6, 0));
        hd.scale.setScalar(1.25);
        const hh = rhead(hd, false);
        fin(hh, [0.08, 0.06, 0], [-0.8, 0.6, 0], [0, 0, 1], 0.24, 5, 1.0); // とさかのひれ
        // 長いひげ
        mirror(hh, (g, sg) => {
          const b = grp(g, 0.3, -0.01, 0.02);
          b.rotation.y = -0.5;
          chain(b, 0, 0, 9, 0.045, [0.008, 0.002], GL, { dir: 1, bz: () => -0.09, az: 0.12, ay: 0.12, w: 3, pz: 0.7, lag: 0.02, ph: sg });
        });
        anim.push(() => ((hd.rotation.z = Math.sin(S.t * 2.6 + 0.6) * 0.12 - S.climb * 0.1), (hd.rotation.y = Math.sin(S.t * 1.9 + 1.5) * 0.1 + S.turn * 0.2)));
        halo(root, 0.5, 0.6, 0, 0.3, 0.25);
      },
      bird() {
        S.w = 6.4;
        S.lift = 0.08;
        const BP = [[-0.32, 0.5, 0], [-0.16, 0.5, 0], [0.02, 0.51, 0], [0.18, 0.55, 0], [0.28, 0.62, 0]], BR = [0.03, 0.1, 0.14, 0.125, 0.08];
        add(sw(BP, BR, { ez: 0.9, nv: 24 }), M1, 0, 0, 0);
        // 体じゅうの羽(うろこのように重なる)。胸は明るい色
        add(coat("bird", featherG, BP, BR, 0.9, 11, 12, 0.13, 0.28, 2.3, 0.08, 0.98), FT2, 0, 0, 0);
        add(coat("birdB", featherG, BP.map((p) => [p[0], p[1] - 0.004, 0]), BR, 0.9, 8, 5, 0.12, 0.3, 2.4, 0.3, 0.95, 0.6, Math.PI), FT, 0, 0, 0);
        // 頭: かぎ形のくちばし(下は開く)・けわしいまゆ・後ろへなびく冠羽
        const hd = head(grp(root, 0.3, 0.64, 0));
        add(sph, M1, 0.06, 0.04, 0, 0, 0, 0.2, 0.1, 0.088, 0.08, hd);
        add(G("bhead", () => {
          const parts = [];
          for (let i = 0; i < 4; i++) for (let j = 0; j < 9; j++) {
            const a = ((j + (i % 2) * 0.5) / 9) * 6.2832, x = 0.11 - i * 0.035, r = 0.055 + i * 0.012;
            parts.push([featherG, bas([x, 0.04 + Math.cos(a) * r, Math.sin(a) * r * 0.9], [-1, 0.5 * Math.cos(a), 0.5 * Math.sin(a)], [0, Math.cos(a), Math.sin(a)], 0.09, 0.09, 0.2)]);
          }
          return merge(parts);
        }), FT2, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
        add(sw([[0.12, 0.045, 0], [0.2, 0.04, 0], [0.265, 0.008, 0], [0.272, -0.045, 0]], [0.046, 0.036, 0.022, 0.002], { ez: 0.72, nv: 14 }), M3, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
        add(sph, M2, 0.135, 0.062, 0, 0, 0, 0, 0.03, 0.022, 0.034, hd); // ろう膜
        const jaw = grp(hd, 0.11, 0.012, 0);
        add(sw([[0, 0, 0], [0.07, -0.012, 0], [0.125, -0.016, 0]], [0.03, 0.022, 0.003], { ez: 0.75, ey: 0.6, nv: 12 }), M3, 0, 0, 0, 0, 0, 0, 1, 1, 1, jaw);
        anim.push(() => (jaw.rotation.z = -0.06 - Math.max(0, Math.sin(S.t * 1.7)) ** 4 * 0.4));
        mirror(hd, (g) => add(sw([[0.05, 0.085, 0.04], [0.11, 0.09, 0.058], [0.16, 0.06, 0.045]], [0.01, 0.018, 0.005], { nv: 8 }), M2, 0, 0, 0, 0, 0, 0, 1, 1, 1, g));
        eye(hd, 0.115, 0.058, 0.066, 0.017);
        const crest = grp(hd, 0.03, 0.1, 0);
        add(G("bcrest", () => {
          const parts = [];
          for (let k = 0; k < 7; k++) {
            const a = (k - 3) * 0.2, l = 0.34 - Math.abs(k - 3) * 0.045;
            parts.push([featherG, bas([0, 0, 0], [-1, 0.45 - Math.abs(a) * 0.3, Math.sin(a) * 0.9], [0.4, 1, 0], l, l, l * 0.8)]);
          }
          return merge(parts);
        }), FT, 0, 0, 0, 0, 0, 0, 1, 1, 1, crest).userData.nb = true;
        anim.push(() => ((crest.rotation.z = Math.sin(S.t * 3.1) * 0.08 + S.climb * 0.15), (hd.rotation.z = Math.sin(S.t * 1.2) * 0.05 - S.climb * 0.2), (hd.rotation.y = Math.sin(S.t * 0.8) * 0.15 + S.turn * 0.25)));
        // 尾羽の扇と、長い飾り羽
        const tg = grp(root, -0.3, 0.5, 0);
        tg.userData.nb = true;
        add(G("btail", () => {
          const parts = [];
          for (let k = 0; k < 9; k++) {
            const a = (k - 4) * 0.13, l = 0.36 - Math.abs(k - 4) * 0.025;
            parts.push([featherG, bas([0.03, Math.abs(k - 4) * -0.004, Math.sin(a) * 0.05], [-Math.cos(a), -0.05, Math.sin(a)], [0, 1, 0], l, l, l * 0.9)]);
          }
          return merge(parts);
        }), FT, 0, 0, 0, 0, 0, 0, 1, 1, 1, tg);
        add(coat("btc", featherG, [[0.06, 0, 0], [-0.12, 0, 0]], [0.06, 0.05], 1.4, 3, 7, 0.16, 0.1, 1.6, 0, 1, 1.5), FT2, 0, 0, 0, 0, 0, 0, 1, 1, 1, tg);
        mirror(tg, (g, sg) => {
          const b = grp(g, 0, 0, 0.03);
          b.rotation.y = 0.12;
          const st = chain(b, 0, 0, 8, 0.06, [0.012, 0.01], FT2, { ey: 0.25, ez: 1.6, az: 0.1, ay: 0.08, w: 3.2, pz: 0.6, lag: 0.04, ph: sg });
          add(featherG, FT, 0.02, 0, 0, 0, Math.PI, 0, 0.3, 0.3, 0.42, st.tip);
          add(sph, GL, -0.2, 0, 0, 0, 0, 0, 0.03, 0.006, 0.02, st.tip);
        });
        anim.push(() => (tg.rotation.z = 0.08 + Math.sin(S.ph - 0.6) * 0.1 * S.amp - S.climb * 0.25));
        // あし(後ろへたたむ)とかぎ爪
        mirror(root, (g, sg) => {
          add(sph, FT2, -0.06, 0.42, 0.07, 0, 0, 0.5, 0.07, 0.09, 0.055, g);
          const l = limb(g, [-0.08, 0.38, 0.075], [[0, 0, 0], [-0.07, -0.05, 0], [-0.15, -0.045, 0]], [0.028, 0.02, 0.016], M3);
          claws(l, [-0.15, -0.045, 0], [-0.75, -0.65, 0], [0, 1, 0], 0.085, 3, 0.55, M2);
          put(hornG(0.2, -1.0), M2, [-0.15, -0.045, 0], [0.6, -0.8, 0], [0, 1, 0], 0.06, 0.06, 0.06, l);
          anim.push(() => (l.rotation.z = Math.sin(S.t * 1.4 + sg) * 0.1 + S.climb * 0.3));
        });
        featherWing(root, 0.1, 0.61, 0.09, 0.66, { dih: 0.2 });
        return { hd, tg, BP, BR };
      },
      beast() {
        S.w = 7.5;
        S.lift = 0.05;
        const BP = [[-0.38, 0.57, 0], [-0.2, 0.55, 0], [0, 0.56, 0], [0.18, 0.59, 0], [0.3, 0.64, 0]], BR = [0.085, 0.11, 0.125, 0.16, 0.12];
        const MM = PM({ color: base.clone().multiplyScalar(0.5).lerp(glow, 0.45), map: tex("fur", 1, 2), roughness: 0.6, metalness: 0.1, emissive: glow, emissiveIntensity: 0.3 }); // たてがみ
        const bd = grp(root);
        add(sw(BP, BR, { ez: 0.8, nv: 26 }), M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, bd);
        add(sw(BP.map((p) => [p[0], p[1] - 0.03, 0]), BR.map((r) => r * 0.85), { ez: 0.7, nv: 20 }), M4, 0, 0, 0, 0, 0, 0, 1, 1, 1, bd);
        add(coat("bfur", tuftG, BP, BR, 0.8, 11, 18, 0.075, 0.2, 0.5, 0.05, 0.75, 2.2), M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, bd);
        add(coat("bmane", tuftG, BP, BR.map((r) => r * 1.02), 0.8, 5, 20, 0.15, 0.42, 0.4, 0.7, 1.0), MM, 0, 0, 0, 0, 0, 0, 1, 1, 1, bd); // 首まわりのたてがみ
        add(coat("bridge", tuftG, BP, BR, 0.8, 10, 1, 0.1, 0.8, 0.4, 0.0, 0.66, 0.01), MM, 0, 0, 0, 0, 0, 0, 1, 1, 1, bd); // 背すじ
        // 肩の鎧(2段)と首輪の宝石
        mirror(bd, (g) => {
          add(hemi, GE, 0.17, 0.66, 0.1, 0.9, 0, 0, 0.11, 0.05, 0.1, g);
          add(hemi, M2, 0.12, 0.62, 0.11, 1.1, 0, 0, 0.09, 0.04, 0.085, g);
          put(hornG(0.2, 0.6), M3, [0.17, 0.7, 0.13], [-0.3, 0.6, 0.7], [0, 1, 0], 0.1, 0.1, 0.1, g);
        });
        // 頭: 鼻面・きば・耳・ひたいの角
        const hd = head(grp(bd, 0.33, 0.69, 0));
        add(sw([[-0.06, -0.03, 0], [0.04, 0.03, 0], [0.12, 0.06, 0]], [0.12, 0.1, 0.085], { nv: 20, ez: 0.9 }), M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
        add(sph, M1, 0.13, 0.07, 0, 0, 0, 0, 0.1, 0.09, 0.088, hd);
        add(sw([[0.15, 0.065, 0], [0.25, 0.045, 0], [0.33, 0.035, 0]], [0.065, 0.048, 0.03], { ez: 0.85, ey: 0.85, nv: 16 }), M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
        add(sph, BK, 0.345, 0.045, 0, 0, 0, 0, 0.022, 0.018, 0.024, hd); // 鼻
        add(tor(0.3), M2, 0.0, 0.0, 0, 0, Math.PI / 2 - 0.5, 0, 0.105, 0.105, 0.105, hd).rotation.z = 0.5;
        add(sph, GL, 0.085, -0.055, 0, 0, 0, 0, 0.022, 0.026, 0.022, hd);
        halo(hd, 0.1, -0.06, 0, 0.2, 0.5);
        mirror(hd, (g) => {
          add(G("bear", () => sweep([[0, 0, 0], [0.0, 0.07, 0.01], [-0.02, 0.15, 0.02]], [0.04, 0.035, 0.002], { nv: 10, ey: 0.35 })), M1, 0.08, 0.13, 0.055, 0.25, 0.3, 0, 1, 1, 1, g); // 耳
          add(sw([[0.1, 0.115, 0.04], [0.16, 0.125, 0.055], [0.22, 0.09, 0.04]], [0.01, 0.02, 0.005], { nv: 8 }), M2, 0, 0, 0, 0, 0, 0, 1, 1, 1, g);
          put(hornG(0.16, -0.5), M3, [0.29, 0.02, 0.03], [0.15, -1, 0.05], [1, 0, 0], 0.1, 0.1, 0.07, g); // 長いきば
          add(G("bteeth", () => merge([0, 1, 2, 3].map((k) => [tooth, bas([0.19 + k * 0.022, 0.012, 0.038 - k * 0.002], [0, -1, 0], [0, 0, 1], 0.02, 0.006, 0.006)]))), M3, 0, 0, 0, 0, 0, 0, 1, 1, 1, g);
          for (let k = 0; k < 3; k++) put(tuftG, MM, [0.08, 0.02 + k * 0.03, 0.08], [-0.7, -0.3 + k * 0.25, 0.6], [0, 1, 0], 0.11, 0.11, 0.05, g); // ほおの毛
        });
        eye(hd, 0.175, 0.095, 0.062, 0.016);
        put(ext("bhorn", [[0, -0.02], [0.2, 0.0], [0.0, 0.03]], 0.004, 0.006), M3, [0.17, 0.14, 0], [0.5, 0.85, 0], [0, 0, 1], 1, 1, 1, hd);
        put(hornG(0.1, 0.5), GL, [0.18, 0.13, 0], [0.55, 0.85, 0], [-1, 0, 0], 0.13, 0.05, 0.03, hd);
        const jaw = grp(hd, 0.14, 0.02, 0);
        add(sw([[0, 0, 0], [0.09, -0.016, 0], [0.165, -0.012, 0]], [0.04, 0.032, 0.016], { ey: 0.6, ez: 0.85, nv: 12 }), M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, jaw);
        mirror(jaw, (g) => put(tooth, M3, [0.145, 0.005, 0.02], [0, 1, 0], [0, 0, 1], 0.035, 0.008, 0.008, g));
        add(sph, GL, 0.07, 0.006, 0, 0, 0, 0, 0.06, 0.006, 0.02, jaw);
        // あし: 肩・ひざ・足首で曲げて、空を駆ける。足先に光
        const legs = [];
        mirror(bd, (g, sg) => {
          for (const fr of [1, 0]) {
            const hip = grp(g, fr ? 0.2 : -0.28, fr ? 0.54 : 0.55, fr ? 0.1 : 0.09);
            add(sph, M1, 0, 0, 0, 0, 0, 0, fr ? 0.075 : 0.09, fr ? 0.1 : 0.12, 0.06, hip);
            add(sw([[0, 0, 0], [fr ? 0.02 : -0.03, -0.1, 0], [0, -0.19, 0]], [0.07, 0.055, 0.04], { nv: 14 }), M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, hip);
            const kn = grp(hip, 0, -0.19, 0);
            add(sw([[0, 0, 0], [fr ? -0.01 : 0.03, -0.09, 0], [0, -0.18, 0]], [0.04, 0.032, 0.026], { nv: 12 }), M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, kn);
            add(tor(0.3), M2, 0, -0.1, 0, Math.PI / 2, 0, 0, 0.036, 0.036, 0.036, kn);
            const pw = grp(kn, 0, -0.18, 0);
            add(sph, M1, 0.03, -0.012, 0, 0, 0, 0, 0.05, 0.03, 0.04, pw);
            claws(pw, [0.06, -0.015, 0], [0.9, -0.4, 0], [0, 1, 0], 0.05, 3, 0.4);
            add(sph, GL, 0.02, -0.035, 0, 0, 0, 0, 0.035, 0.008, 0.03, pw);
            halo(pw, 0.02, -0.04, 0, 0.26, 0.5);
            legs.push([hip, kn, pw, fr, (fr ? 0 : 2.6) + (sg > 0 ? 0 : 0.7)]);
          }
        });
        anim.push(() => {
          for (const [hip, kn, pw, fr, p0] of legs) {
            const a = S.ph + p0;
            hip.rotation.z = Math.sin(a) * 0.6 + (fr ? 0.25 : -0.25);
            kn.rotation.z = (fr ? -1 : 1) * (0.35 + 0.35 * Math.sin(a + (fr ? 1.3 : -1.3)));
            pw.rotation.z = (fr ? 1 : -1) * 0.3 * Math.sin(a + 2);
          }
          // 駆けるたびに背中が伸び縮みする
          bd.rotation.z = Math.sin(S.ph + 0.5) * 0.07;
          hd.rotation.z = -Math.sin(S.ph + 0.5) * 0.1 - S.climb * 0.15 + 0.05;
          hd.rotation.y = S.turn * 0.25;
          jaw.rotation.z = -0.1 - Math.max(0, Math.sin(S.t * 1.5)) ** 3 * 0.3;
        });
        // ふさふさの尾
        chain(bd, -0.4, 0.6, 8, 0.065, (k) => 0.03 + 0.03 * Math.sin((k / 8) * Math.PI), M1, {
          bz: (k) => (k < 2 ? -0.35 : 0.08), az: 0.12, ay: 0.14, w: 4, pz: 0.6, lag: 0.06,
          each: (j, k, ra) => {
            for (let i = 0; i < 5; i++) {
              const a = (i / 5) * 6.2832 + k;
              put(tuftG, k > 4 ? MM : M1, [0, Math.cos(a) * ra * 0.7, Math.sin(a) * ra * 0.7], [-1, Math.cos(a) * 0.55, Math.sin(a) * 0.55], [0, Math.cos(a), Math.sin(a)], 0.06 + ra, 0.06 + ra, 0.04, j);
            }
          },
        });
        return { bd, hd, legs, jaw, BP, BR, MM };
      },
      insect() {
        S.w = 26;
        S.lift = 0.012;
        M1.clearcoat = 1;
        M1.roughness = 0.25;
        M1.metalness = 0.6;
        M1.iridescence = 0.8;
        const IW = PM({ color: lin(0xffffff).lerp(glow, 0.4), map: tex("wingI"), alphaMap: tex("wingI"), transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, roughness: 0.15, metalness: 0, emissive: glow, emissiveIntensity: 0.5, emissiveMap: tex("wingI"), iridescence: 1 });
        // 胸・頭・角
        add(sw([[-0.1, 0.5, 0], [0.04, 0.52, 0], [0.2, 0.5, 0]], [0.09, 0.13, 0.075], { nv: 24, ez: 1.05 }), M1, 0, 0, 0);
        add(hemi, M2, 0.07, 0.56, 0, 0, 0, -0.15, 0.13, 0.1, 0.14); // 胸の盾
        add(tor(0.08), GL, 0.07, 0.565, 0, Math.PI / 2, 0, 0, 0.125, 0.135, 0.125).rotation.y = -0.15;
        const hd = head(grp(root, 0.24, 0.47, 0));
        add(sph, M1, 0.03, 0, 0, 0, 0, 0, 0.07, 0.06, 0.075, hd);
        const ME = PM({ color: glow.clone().multiplyScalar(0.4), emissive: glow, emissiveIntensity: 1.3, emissiveMap: tex("scale", 5, 4), bumpMap: tex("scale", 5, 4), bumpScale: 0.004, roughness: 0.15, clearcoat: 1 });
        mirror(hd, (g, sg) => {
          add(sph, ME, 0.06, 0.02, 0.05, 0, 0, 0, 0.04, 0.045, 0.036, g); // 複眼
          halo(g, 0.08, 0.02, 0.08, 0.16, 0.4);
          const md = grp(g, 0.08, -0.03, 0.03);
          put(hornG(0.16, 0.9, 0.08), M3, [0, 0, 0], [1, -0.15, 0.5], [0, 0, -1], 0.17, 0.17, 0.1, md); // 大あご
          anim.push(() => (md.rotation.y = Math.sin(S.t * 3) * 0.2 + 0.1));
          const an = grp(g, 0.06, 0.05, 0.03);
          an.rotation.set(0, -0.4, 0.7);
          chain(an, 0, 0, 9, 0.05, [0.007, 0.002], M2, { dir: 1, bz: () => -0.1, az: 0.1, ay: 0.1, w: 3.4, pz: 0.6, lag: 0.02, ph: sg });
        });
        add(sw([[0.2, 0.56, 0], [0.34, 0.63, 0], [0.47, 0.76, 0], [0.5, 0.9, 0]], [0.04, 0.03, 0.022, 0.012], { nv: 14 }), M2, 0, 0, 0); // 大きな角
        mirror(root, (g) => put(hornG(0.25, 0.7), M2, [0.5, 0.89, 0.0], [0.3, 0.6, 0.75], [1, 0, 0], 0.13, 0.13, 0.13, g));
        add(sph, GL, 0.5, 0.9, 0, 0, 0, 0, 0.016);
        halo(root, 0.5, 0.9, 0, 0.2, 0.5);
        // 腹: 節ごとに光る帯。先は針
        const rr = [0.095, 0.12, 0.125, 0.11, 0.09, 0.065, 0.04, 0.02];
        const ab = chain(root, -0.1, 0.5, 7, 0.078, (k) => rr[k], M1, {
          bz: () => 0.1, az: 0.05, ay: 0.04, w: 3, pz: 0.5, lag: 0.03,
          each: (j, k, ra) => {
            add(tor(0.06), GL, 0, 0, 0, 0, Math.PI / 2, 0, ra * 1.0, ra * 1.0, ra, j);
            add(tor(0.16), M2, -0.03, 0, 0, 0, Math.PI / 2, 0, ra * 0.98, ra * 0.98, ra * 0.98, j);
          },
        });
        put(hornG(0.3, -0.6), M3, [0, 0, 0], [-1, 0, 0], [0, 1, 0], 0.12, 0.12, 0.12, ab.tip);
        add(sph, GL, -0.11, -0.03, 0, 0, 0, 0, 0.012, 0.012, 0.012, ab.tip);
        // かたい前羽(開いて立てる)と、うすい後ろ羽(速くふるえる。残像を重ねる)
        mirror(root, (g, sg) => {
          g.userData.nb = true;
          const el = grp(g, 0.02, 0.6, 0.05);
          const elG = G("elytra", () => new THREE.SphereGeometry(1, 24, 12, 0, Math.PI));
          add(elG, GE, -0.27, 0, 0.02, Math.PI / 2, 0, 0, 0.3, 0.1, 0.06, el);
          add(elG, M2, -0.27, -0.004, 0.02, Math.PI / 2, 0, 0, 0.29, 0.095, 0.04, el);
          anim.push(() => (el.rotation.set(-0.9 + Math.sin(S.t * 9) * 0.03, 0.75, 0)));
          for (const [bx, L, d] of [[0.0, 0.62, 0.35], [-0.07, 0.48, 0.9]]) {
            const pv = grp(g, bx, 0.61, 0.05);
            pv.rotation.y = -d;
            const bl = [0, 0.4, 0.8].map((lagp) => add(G("iwing", () => {
              const pos = [], uv = [], idx = [];
              for (let i = 0; i <= 12; i++) {
                const s = i / 12, w = 0.17 * Math.pow(Math.sin(Math.PI * Math.pow(s, 0.6)), 0.7);
                pos.push(-w * 1.5, 0, s, w * 0.4, 0, s);
                uv.push(0, s, 1, s);
                if (i < 12) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
              }
              return geoOf(pos, null, uv, idx);
            }), IW, 0, 0, 0, 0, 0, 0, L, L, L, pv));
            anim.push(() => bl.forEach((b, i) => (b.rotation.x = -0.35 - Math.sin(S.ph + d * 2 - i * 0.55) * 0.75)));
          }
          // 6本のあし(3節)
          for (let k = 0; k < 3; k++) {
            const l = limb(g, [0.14 - k * 0.11, 0.43, 0.07], [[0, 0, 0], [0.02 - k * 0.03, 0.02, 0.12], [0.04 - k * 0.06, -0.14, 0.17], [0.0 - k * 0.07, -0.26, 0.13]], [0.022, 0.018, 0.012, 0.006], M2, { nv: 10 });
            put(hornG(0.25, -0.8), M3, [0.0 - k * 0.07, -0.26, 0.13], [0.2, -1, -0.2], [1, 0, 0], 0.05, 0.05, 0.05, l);
            anim.push(() => ((l.rotation.x = Math.sin(S.t * 5 + k * 2 + sg) * 0.12), (l.rotation.z = Math.sin(S.t * 3.7 + k) * 0.1)));
          }
        });
        anim.push(() => (hd.rotation.z = Math.sin(S.t * 2) * 0.06));
      },
      // o: { noSword, noShield, noPlume(羽かざりなし), capeLen・capeW(マントの長さ・幅の倍率), capeMat } 返り値は部品(専用の姿が使う)
      knight(o = {}) {
        S.w = 2.2;
        S.lift = 0.035;
        const fig = grp(root);
        fig.rotation.z = -0.3;
        const SW = PM({ color: lin(0xdfe6f0), metalness: 1, roughness: 0.14, clearcoat: 1, emissive: glow, emissiveIntensity: 0.12 });
        const CP = PM({ color: gold ? lin(0x8a1420) : base.clone().multiplyScalar(0.6).lerp(glow, 0.15), map: tex("cloth", 2, 1), bumpMap: tex("cloth", 2, 1), bumpScale: 0.004, side: THREE.DoubleSide, roughness: 0.75, metalness: 0, sheen: 1, emissive: glow, emissiveIntensity: 1.2, emissiveMap: tex("clothE", 2, 1) });
        // 胴よろい: 胸当て・腹の段(3枚)・腰の板
        add(sw([[0, 0.5, 0], [0, 0.6, 0], [0, 0.72, 0], [0, 0.82, 0]], [0.085, 0.078, 0.125, 0.085], { ey: 0.78, ez: 1.1, nv: 24 }), M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, fig);
        add(sph, GE, 0.035, 0.725, 0, 0, 0, 0, 0.085, 0.085, 0.12, fig);
        for (let k = 0; k < 3; k++) add(tor(0.16), M2, 0, 0.635 - k * 0.045, 0, Math.PI / 2, 0, 0, 0.066 + k * 0.006, 0.086 + k * 0.007, 0.07, fig);
        add(sph, GL, 0.112, 0.735, 0, 0, 0, 0, 0.014, 0.024, 0.024, fig);
        add(tor(0.25), M2, 0.112, 0.735, 0, 0, Math.PI / 2, 0, 0.03, 0.03, 0.03, fig);
        halo(fig, 0.13, 0.735, 0, 0.22, 0.5);
        add(tor(0.3), M2, 0, 0.855, 0, Math.PI / 2, 0, 0, 0.05, 0.06, 0.05, fig); // のど当て
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * 6.2832 + 0.52;
          add(hemi, k % 2 ? M2 : M1, Math.cos(a) * 0.07, 0.5, Math.sin(a) * 0.09, Math.PI + Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35, 0.045, 0.12, 0.055, fig); // 腰の板
        }
        // かぶと: 面ぼおの光るすき間・とさか・羽かざり
        const hd = head(grp(fig, 0.01, 0.93, 0));
        add(sph, M1, 0, 0, 0, 0, 0, 0, 0.078, 0.084, 0.074, hd);
        add(sw([[0.02, -0.06, 0], [0.065, -0.03, 0], [0.085, 0.0, 0]], [0.05, 0.05, 0.03], { nv: 16, ey: 1, ez: 1.25 }), M2, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd); // 面ぼお
        add(tor(0.085, 2.3), GL, 0.012, 0.012, 0, Math.PI / 2, 0, 0, 0.073, 0.07, 0.07, hd).rotation.z = -1.15;
        halo(hd, 0.09, 0.012, 0, 0.2, 0.5);
        add(ext("kcrest", [[0.07, 0.03], [0.04, 0.1], [-0.04, 0.125], [-0.11, 0.09], [-0.14, 0.02], [-0.07, 0.06], [0, 0.07]], 0.006, 0.006, 40), M2, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
        mirror(hd, (g) => put(ext("kwing", [[0, 0], [0.02, 0.05], [-0.06, 0.13], [-0.03, 0.06], [-0.1, 0.07], [-0.04, 0.02], [-0.07, -0.01]], 0.003, 0.004), gold ? M2 : GE, [0, 0.02, 0.07], [1, 0.2, -0.25], [0, 1, 0], 1, 1, 1, g)); // 耳の羽かざり
        if (!o.noPlume) {
          const pl = grp(hd, -0.1, 0.09, 0);
          pl.userData.nb = true;
          add(G("kplume", () => merge([0, 1, 2, 3, 4].map((k) => [featherG, bas([0, 0, 0], [-1, 0.5 - k * 0.22, 0], [0.3, 1, 0], 0.3 - k * 0.02, 0.3, 0.3)]))), FT2, 0, 0, 0, 0, 0, 0, 1, 1, 1, pl);
          anim.push(() => (pl.rotation.z = Math.sin(S.t * 5) * 0.08 - 0.1));
        }
        // 肩当て(3段)・腕・こて
        const arm = (sg) => {
          const g = grp(fig);
          g.scale.z = sg;
          for (let k = 0; k < 3; k++) add(hemi, k === 1 ? GE : M2, 0, 0.81 - k * 0.03, 0.165 + k * 0.028, 0.75 + k * 0.3, 0, 0, 0.09 - k * 0.012, 0.06, 0.09 - k * 0.01, g);
          put(hornG(0.2, 0.4), M2, [0, 0.86, 0.17], [-0.1, 0.7, 0.7], [0, 1, 0], 0.08, 0.08, 0.08, g);
          const sh = grp(g, 0, 0.79, 0.19);
          add(sw([[0, 0, 0], [0.005, -0.08, 0.005], [0.01, -0.16, 0]], [0.042, 0.044, 0.036], { nv: 14 }), M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, sh);
          const el = grp(sh, 0.01, -0.16, 0);
          add(sph, M2, 0, 0, 0, 0, 0, 0, 0.044, 0.044, 0.044, el);
          add(sw([[0, 0, 0], [0.07, -0.01, 0], [0.15, -0.01, 0]], [0.036, 0.048, 0.034], { nv: 14 }), M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, el);
          add(tor(0.22), GL, 0.075, -0.01, 0, 0, Math.PI / 2, 0, 0.046, 0.046, 0.046, el);
          add(sph, M2, 0.18, -0.01, 0, 0, 0, 0, 0.04, 0.036, 0.04, el); // にぎりこぶし
          return { g, sh, el };
        };
        const ar = arm(1), al = arm(-1);
        // 大剣: 光るみぞ・つば・柄頭
        if (!o.noSword) {
        const sword = grp(ar.el, 0.18, -0.01, 0);
        sword.rotation.set(0, 0, 0.9);
        add(ext("kblade", [[0, -0.032], [0.5, -0.026], [0.66, 0], [0.5, 0.026], [0, 0.032]], 0.002, 0.008), SW, 0.04, 0, 0, 0, 0, 0, 1, 1, 1, sword);
        add(boxG, GL, 0.3, 0, 0, 0, 0, 0, 0.48, 0.008, 0.02, sword);
        add(sw([[0.03, -0.1, 0], [0.045, -0.05, 0], [0.04, 0, 0], [0.045, 0.05, 0], [0.03, 0.1, 0]], [0.008, 0.016, 0.022, 0.016, 0.008], { nv: 10 }), M2, 0, 0, 0, 0, 0, 0, 1, 1, 1, sword);
        add(sph, GL, 0.042, 0, 0, 0, 0, 0, 0.016, 0.016, 0.026, sword);
        add(cylG, BK, -0.04, 0, 0, 0, 0, Math.PI / 2, 0.014, 0.14, 0.014, sword);
        add(sph, M2, -0.12, 0, 0, 0, 0, 0, 0.024, 0.024, 0.024, sword);
        halo(sword, 0.68, 0, 0, 0.25, 0.5);
        }
        // 盾: ふちどり・中央の紋
        if (!o.noShield) {
        const shd = grp(al.el, 0.1, -0.02, 0.07);
        shd.rotation.set(0.15, 0, 1.2);
        add(ext("kshield", [[0, 0.17], [0.11, 0.15], [0.13, 0.02], [0.08, -0.12], [0, -0.21], [-0.08, -0.12], [-0.13, 0.02], [-0.11, 0.15]], 0.012, 0.01, 48), M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, shd);
        add(ext("kshield2", [[0, 0.13], [0.08, 0.115], [0.095, 0.02], [0.06, -0.09], [0, -0.16], [-0.06, -0.09], [-0.095, 0.02], [-0.08, 0.115]], 0.012, 0.006, 48), GE, 0, 0, 0.012, 0, 0, 0, 1, 1, 1, shd);
        add(sph, M2, 0, 0.0, 0.02, 0, 0, 0, 0.04, 0.04, 0.025, shd);
        add(sph, GL, 0, 0.0, 0.04, 0, 0, 0, 0.018, 0.018, 0.012, shd);
        add(tor(0.1), GL, 0, 0, 0.026, 0, 0, 0, 0.062, 0.062, 0.062, shd);
        }
        // 脚: もも当て・ひざ当て・すね当て・とがった鉄ぐつ。足の裏から光を噴く
        const legs = [];
        for (const sg of [1, -1]) {
          const hip = grp(fig, 0, 0.5, sg * 0.062);
          add(sw([[0, 0, 0], [0.015, -0.1, 0], [0, -0.2, 0]], [0.062, 0.06, 0.044], { nv: 16 }), M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, hip);
          const kn = grp(hip, 0, -0.2, 0);
          add(sph, M2, 0.012, 0, 0, 0, 0, 0, 0.05, 0.05, 0.048, kn);
          put(hornG(0.3, 0.3), M2, [0.05, 0.0, 0], [1, 0.5, 0], [0, 1, 0], 0.06, 0.06, 0.06, kn);
          add(sw([[0, 0, 0], [-0.015, -0.1, 0], [0, -0.2, 0]], [0.042, 0.05, 0.03], { nv: 16 }), M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, kn);
          add(tor(0.2), GL, 0, -0.035, 0, Math.PI / 2, 0, 0, 0.044, 0.044, 0.044, kn);
          add(sw([[-0.03, -0.2, 0], [0.03, -0.235, 0], [0.11, -0.24, 0]], [0.03, 0.036, 0.008], { nv: 12, ey: 0.7 }), M2, 0, 0, 0, 0, 0, 0, 1, 1, 1, kn);
          const jet = add(G("jet", () => new THREE.ConeGeometry(1, 1, 16, 1, true).rotateX(Math.PI).translate(0, -0.5, 0)), GL, 0, -0.25, 0, 0, 0, 0, 0.025, 0.16, 0.025, kn);
          jet.userData.nb = true;
          halo(kn, 0, -0.27, 0, 0.3, 0.5);
          legs.push([hip, kn, jet, sg]);
        }
        // マント(風になびく)
        const cL = o.capeLen || 1, cW = o.capeW || 1;
        const cape = sheet(12, 14, (u, v, t, out) => {
          const w = (Math.sin(t * 5 - v * 6 + u * 2.5) * 0.04 * v + Math.sin(t * 3.1 - v * 3.5 - u * 3) * 0.03 * v) * cL;
          out[0] = -0.075 - v * 0.42 * cL - Math.sin(u * Math.PI) * 0.03 * (1 - v);
          out[1] = 0.845 - v * 0.33 * cL - v * v * 0.12 * cL + w + S.climb * -0.1 * v * v;
          out[2] = (u - 0.5) * (0.27 + v * 0.3) * cW + Math.sin(t * 4 - v * 5) * 0.02 * v;
        });
        add(cape.g, o.capeMat || CP, 0, 0, 0, 0, 0, 0, 1, 1, 1, fig).userData.nb = true;
        anim.push(() => {
          cape.upd(S.t);
          for (const [hip, kn, jet, sg] of legs) {
            hip.rotation.z = -0.15 + sg * 0.22 + Math.sin(S.t * 1.6 + sg) * 0.06;
            kn.rotation.z = -0.5 - sg * 0.2;
            jet.scale.y = 0.14 + Math.sin(S.t * 31 + sg) * 0.03 + S.climb * 0.08;
          }
          fig.rotation.z = -0.3 - S.climb * 0.1;
          hd.rotation.z = 0.22 + Math.sin(S.t * 0.9) * 0.04;
          hd.rotation.y = Math.sin(S.t * 0.6) * 0.2 + S.turn * 0.3;
          ar.sh.rotation.set(0.25, 0, 0.5 + Math.sin(S.t * 1.8) * 0.1);
          ar.el.rotation.z = 0.35 + Math.sin(S.t * 1.8 + 0.6) * 0.12;
          al.sh.rotation.set(0.2, 0, 0.3 + Math.sin(S.t * 1.5 + 2) * 0.06);
          al.el.rotation.z = 0.5;
        });
        return { fig, hd, ar, al, legs, SW, CP };
      },
      // スプロケット・パラディン: 歯車を重ねた重い鎧・大きな歯車の盾・クランクの戦鎚
      gearPaladin() {
        const { fig, hd, ar, al, legs } = BUILD.knight({ noSword: true, noShield: true, noPlume: true, capeLen: 0.85, capeW: 1.25 });
        S.w = 1.9;
        const BR = PM({ color: lin(0x9a6a2a), map: pt, bumpMap: pt, bumpScale: 0.004, metalness: 0.95, roughness: 0.28, clearcoat: 0.6, clearcoatRoughness: 0.2 }); // 真ちゅうの歯車
        // 胸の歯車(回る)と、たすきがけのチェーン・腰のチェーン
        gearAt(fig, [0.1, 0.735, 0], [1, 0, 0], 0.085, gearG(14, 0.16, 5), BR, 0.8);
        add(sph, GL, 0.11, 0.735, 0, 0, 0, 0, 0.022, 0.022, 0.022, fig);
        add(chainG("psash", [[0.02, 0.86, 0.13], [0.095, 0.79, 0.06], [0.11, 0.69, -0.03], [0.085, 0.58, -0.1], [0.02, 0.52, -0.12]], 0.01), M2, 0, 0, 0, 0, 0, 0, 1, 1, 1, fig);
        add(chainG("pbelt", Array.from({ length: 12 }, (_, k) => [Math.cos((k / 12) * 6.2832) * 0.094, 0.53, Math.sin((k / 12) * 6.2832) * 0.122]), 0.009, true), M2, 0, 0, 0, 0, 0, 0, 1, 1, 1, fig);
        // 肩: 大きな歯車の肩当てと、とげ
        mirror(fig, (g) => {
          gearAt(g, [0, 0.875, 0.19], [0, 0.75, 0.66], 0.115, gearG(12, 0.2, 0), BR, 0.5);
          add(sph, M2, 0, 0.88, 0.2, 0, 0, 0, 0.04, 0.03, 0.04, g);
          put(hornG(0.25, 0.3), GE, [-0.02, 0.88, 0.25], [-0.2, 0.6, 0.75], [0, 1, 0], 0.09, 0.09, 0.09, g);
          add(hemi, GE, 0.0, 0.62, 0.105, 0, 0, 0.4, 0.06, 0.03, 0.05, g); // 腰の横の厚い板
        });
        // かぶとの上の歯車のとさか(回る)
        gearAt(hd, [-0.015, 0.06, 0], [0, 0, 1], 0.085, gearG(16, 0.12, 4), BR, -0.7);
        add(boxG, GE, 0.035, -0.02, 0, 0, 0, 0, 0.05, 0.05, 0.13, hd); // 厚いあご当て
        // ひざとすねの歯車
        for (const [hip, kn] of legs) {
          add(hemi, BR, 0.03, -0.1, 0, 0, 0, -Math.PI / 2, 0.075, 0.035, 0.07, hip);
          gearAt(kn, [0.05, 0, 0], [1, 0, 0], 0.045, gearG(10, 0.25, 0), BR, 1.2);
          add(hemi, M2, 0.02, -0.12, 0, 0, 0, -Math.PI / 2, 0.065, 0.03, 0.055, kn);
        }
        // 盾: 大きなチェーンリング(外の歯がゆっくり回る)・中の板・光る軸
        const shd = grp(al.el, 0.1, -0.02, 0.085);
        shd.rotation.set(0.15, 0, 1.2);
        const sg1 = add(gearG(36, 0.1, 5), BR, 0, 0, 0, 0, 0, 0, 0.24, 0.24, 0.24, shd);
        spins.push([sg1, 0.35]);
        add(gearG(18, 0.14, 0), GE, 0, 0, 0.018, 0, 0, 0, 0.12, 0.12, 0.12, shd);
        add(tor(0.12), GL, 0, 0, 0.02, 0, 0, 0, 0.19, 0.19, 0.19, shd);
        add(sph, M2, 0, 0, 0.03, 0, 0, 0, 0.045, 0.045, 0.03, shd);
        add(sph, GL, 0, 0, 0.05, 0, 0, 0, 0.02, 0.02, 0.014, shd);
        halo(shd, 0, 0, 0.06, 0.3, 0.5);
        // 戦鎚: 柄・ハブの頭・両側の歯車・前へのびるクランクの腕
        const hm = grp(ar.el, 0.18, -0.01, 0);
        hm.rotation.set(0, 0, 0.05);
        add(cylG, BK, 0.17, 0, 0, 0, 0, Math.PI / 2, 0.014, 0.5, 0.014, hm);
        add(sph, M2, -0.08, 0, 0, 0, 0, 0, 0.025, 0.025, 0.025, hm);
        add(cylG, M1, 0.43, 0, 0, Math.PI / 2, 0, 0, 0.055, 0.17, 0.055, hm);
        add(tor(0.2), GL, 0.43, 0, 0, 0, 0, 0, 0.058, 0.058, 0.058, hm);
        for (const sz of [-1, 1]) gearAt(hm, [0.43, 0, sz * 0.085], [0, 0, 1], 0.065, gearG(10, 0.25, 0), BR, sz * 2);
        put(crankG, M2, [0.43, 0, 0], [1, 0.25, 0], [0, 1, 0], 0.15, 0.15, 0.3, hm);
        put(crankG, M2, [0.43, 0, 0], [-0.3, -1, 0], [1, 0, 0], 0.09, 0.09, 0.3, hm);
        halo(hm, 0.43, 0, 0, 0.25, 0.5);
        anim.push(() => {
          hm.rotation.z = 0.05 + Math.sin(S.t * 1.8 + 0.6) * 0.08;
        });
      },
      // スプロケット・エンペラー: 背中に回る巨大な歯車の光輪・歯車の王冠・長いマント・チェーンリングの大剣
      gearEmperor() {
        const { fig, hd, ar, SW } = BUILD.knight({ noSword: true, noShield: true, noPlume: true, capeLen: 1.5, capeW: 1.4 });
        S.w = 1.5;
        const AU = PM({ color: lin(0xe8b440), map: pt, bumpMap: pt, bumpScale: 0.003, metalness: 1, roughness: 0.2, clearcoat: 0.8, clearcoatRoughness: 0.12, emissive: glow, emissiveIntensity: 0.08 }); // 金
        // 光輪: 大歯車(回る)・逆に回る内の歯車・魔法陣・光
        const hl = grp(fig, -0.25, 0.93, 0);
        hl.rotation.y = Math.PI / 2;
        hl.userData.nb = true;
        const g1 = add(gearG(40, 0.08, 8), AU, 0, 0, 0, 0, 0, 0, 0.36, 0.36, 0.36, hl);
        const g2 = add(gearG(24, 0.12, 6), GE, 0, 0, -0.02, 0, 0, 0, 0.22, 0.22, 0.22, hl);
        add(tor(0.05), GL, 0, 0, 0, 0, 0, 0, 0.325, 0.325, 0.325, hl);
        add(tor(0.06), GL, 0, 0, 0, 0, 0, 0, 0.18, 0.18, 0.18, hl);
        const rn = add(annulus(0.8), RN, 0, 0, 0.012, Math.PI / 2, 0, 0, 0.29, 0.29, 0.29, hl);
        halo(hl, 0, 0, 0, 1.1, 0.35);
        // 王冠: 金の輪に、歯車の歯が上を向いて並ぶ。前に光る石
        add(tor(0.22), AU, 0, 0.07, 0, Math.PI / 2, 0, 0, 0.078, 0.078, 0.078, hd);
        add(G("crownT", () => merge(Array.from({ length: 10 }, (_, k) => {
          const a = (k / 10) * 6.2832;
          return [tooth, bas([Math.cos(a) * 0.078, 0.075, Math.sin(a) * 0.078], [0, 1, 0], [Math.cos(a), 0, Math.sin(a)], k % 2 ? 0.05 : 0.08, 0.016, 0.016)];
        }))), AU, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
        xt(hd, GL, [0.085, 0.085, 0], [0.2, 1, 0], 0.05, 0.012);
        halo(hd, 0.09, 0.09, 0, 0.18, 0.6);
        // 肩の金の歯車・胸の紋章の歯車・金のチェーン
        mirror(fig, (g) => {
          gearAt(g, [0, 0.885, 0.19], [0, 0.75, 0.66], 0.13, gearG(14, 0.18, 6), AU, 0.6);
          put(hornG(0.25, 0.4), AU, [-0.03, 0.89, 0.26], [-0.4, 0.75, 0.6], [0, 1, 0], 0.13, 0.13, 0.13, g);
        });
        gearAt(fig, [0.1, 0.735, 0], [1, 0, 0], 0.09, gearG(20, 0.14, 6), AU, 0.5);
        add(sph, GL, 0.115, 0.735, 0, 0, 0, 0, 0.026, 0.026, 0.026, fig);
        add(chainG("esash", [[0.02, 0.86, -0.13], [0.095, 0.79, -0.06], [0.11, 0.69, 0.03], [0.085, 0.58, 0.1], [0.02, 0.52, 0.12]], 0.009), AU, 0, 0, 0, 0, 0, 0, 1, 1, 1, fig);
        // 大剣: 長い刃・光るみぞ・チェーンリングのつば・クランクの十字つば
        const sw2 = grp(ar.el, 0.18, -0.01, 0);
        sw2.rotation.set(0, 0, 0.95);
        sw2.userData.nb = true;
        add(ext("eblade", [[0, -0.042], [0.68, -0.034], [0.84, 0], [0.68, 0.034], [0, 0.042]], 0.004, 0.009), SW, 0.05, 0, 0, 0, 0, 0, 1, 1, 1, sw2);
        add(boxG, GL, 0.4, 0, 0, 0, 0, 0, 0.66, 0.01, 0.022, sw2);
        gearAt(sw2, [0.05, 0, 0], [1, 0, 0], 0.075, gearG(16, 0.2, 5), AU, 1.5);
        for (const sy of [-1, 1]) put(crankG, AU, [0.045, 0, 0], [0, sy, 0], [1, 0, 0], 0.13, 0.13, 0.25, sw2);
        add(cylG, BK, -0.05, 0, 0, 0, 0, Math.PI / 2, 0.014, 0.16, 0.014, sw2);
        gearAt(sw2, [-0.135, 0, 0], [1, 0, 0], 0.03, gearG(8, 0.4, 0), AU, -2);
        halo(sw2, 0.86, 0, 0, 0.3, 0.5);
        // まわりを回る小さな歯車
        const orb = [0, 1, 2, 3].map((k) => {
          const g = grp(fig);
          g.userData.nb = true;
          gearAt(g, [0, 0, 0], [0.3, 1, 0.2], 0.045, gearG(10, 0.25, 0), k % 2 ? AU : GE, 2.5);
          return g;
        });
        anim.push(() => {
          const t = S.t;
          g1.rotation.z = t * 0.25;
          g2.rotation.z = -t * 0.45;
          rn.rotation.y = t * 0.6;
          hl.position.y = 0.93 + Math.sin(t * 1.2) * 0.008;
          orb.forEach((g, k) => {
            const a = t * 0.9 + k * 1.5708;
            g.position.set(Math.cos(a) * 0.3, 0.55 + Math.sin(t * 1.3 + k) * 0.06, Math.sin(a) * 0.3);
          });
          sw2.rotation.z = 0.95 + Math.sin(S.t * 1.8 + 0.6) * 0.06;
        });
      },
      // ケイデンス・ナイト: フードとマントの魔法騎士。体ほどの長さの光る大剣を前へ構えて滑空する
      runeKnight() {
        const CM = PM({ color: base.clone().multiplyScalar(0.4).lerp(lin(0x14203a), 0.45), map: tex("cloth", 3, 1), bumpMap: tex("cloth", 3, 1), bumpScale: 0.004, side: THREE.DoubleSide, roughness: 0.72, metalness: 0.05, sheen: 0.35, sheenColor: glow, emissive: glow, emissiveIntensity: 1.1, emissiveMap: tex("clothE", 3, 1) });
        const { fig, hd, ar, al, legs } = BUILD.knight({ noSword: true, noShield: true, noPlume: true, capeLen: 1.35, capeW: 1.15, capeMat: CM });
        S.w = 1.4;
        S.lift = 0.012;
        M1.color.copy(lin(0xaebdd0)); // 鎧は青みの銀(緑の光と金の縁どり)
        // フード(顔の前はあく)と、うしろへたれる先
        add(G("hood", () => new THREE.SphereGeometry(1, 28, 16, Math.PI + 0.95, Math.PI * 2 - 1.9, 0, Math.PI * 0.62)), CM, -0.012, 0.0, 0, 0, 0, 0, 0.1, 0.108, 0.098, hd);
        add(sw([[-0.04, 0.05, 0], [-0.12, 0.06, 0], [-0.2, 0.0, 0], [-0.24, -0.08, 0]], [0.07, 0.05, 0.025, 0.004], { nv: 14 }, "hoodtip"), CM, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
        add(tor(0.08), GL, 0.045, 0.0, 0, 0, Math.PI / 2, 0, 0.088, 0.096, 0.09, hd); // フードのふちの光
        // ローブのすそ(腰からなびく)
        robe(fig, CM, 0.56, 0.36, 0.105, 0.2, 0.14, 6);
        // 光る紋様: 胸の魔法陣
        add(annulus(0.8), RN, 0.1, 0.735, 0, 0, 0, Math.PI / 2, 0.075, 0.075, 0.075, fig);
        // 大剣: 体ほどの長さの光る刃・ルーンの帯・三日月のつば・宝玉(杖の飾り)・柄頭の結晶
        const RN2 = new THREE.MeshBasicMaterial({ color: glow.clone().multiplyScalar(1.6), map: tex("rune", 6, 1), transparent: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false });
        const BL = PM({ color: lin(0xd8f4ff), metalness: 0.9, roughness: 0.12, clearcoat: 1, emissive: glow, emissiveIntensity: 0.35 });
        const sw2 = grp(ar.el, 0.18, -0.01, 0);
        sw2.userData.nb = true;
        add(ext("rblade", [[0, -0.05], [0.78, -0.04], [0.98, 0], [0.78, 0.04], [0, 0.05]], 0.004, 0.009), BL, 0.06, 0, 0, 0, 0, 0, 1, 1, 1, sw2);
        const core = add(boxG, GL, 0.47, 0, 0, 0, 0, 0, 0.82, 0.014, 0.024, sw2);
        for (const sz of [-1, 1]) add(planeG, RN2, 0.47, 0, sz * 0.016, 0, 0, 0, 0.8, 0.06, 1, sw2);
        add(tor(0.13, 3.3), M2, 0.05, 0, 0, 0, 0, Math.PI / 2 - 0.08, 0.1, 0.1, 0.1, sw2);
        add(sph, GL, 0.05, 0, 0, 0, 0, 0, 0.034, 0.034, 0.034, sw2);
        add(tor(0.2), M2, 0.05, 0, 0, 0, Math.PI / 2, 0, 0.04, 0.04, 0.04, sw2);
        const oh = halo(sw2, 0.05, 0, 0, 0.32, 0.6);
        add(cylG, BK, -0.05, 0, 0, 0, 0, Math.PI / 2, 0.014, 0.16, 0.014, sw2);
        add(tor(0.3), M2, -0.08, 0, 0, 0, Math.PI / 2, 0, 0.018, 0.018, 0.018, sw2);
        xt(sw2, GL, [-0.16, 0, 0], [-1, 0, 0], 0.07, 0.016);
        halo(sw2, 1.04, 0, 0, 0.35, 0.55);
        // 刃のまわりを回る魔法の輪
        const rr = [0.4, 0.72].map((x, k) => add(annulus(0.8), RN, x, 0, 0, 0, 0, Math.PI / 2, 0.085 - k * 0.02, 0.085 - k * 0.02, 0.085 - k * 0.02, sw2));
        // 左手の前に浮かぶ魔法陣(2重)
        const mc = grp(al.el, 0.27, -0.01, 0);
        mc.userData.nb = true;
        const mc1 = add(annulus(0.82), RN, 0, 0, 0, 0, 0, Math.PI / 2, 0.14, 0.14, 0.14, mc);
        const mc2 = add(annulus(0.7), RN, 0.01, 0, 0, 0, 0, Math.PI / 2, 0.085, 0.085, 0.085, mc);
        halo(mc, 0, 0, 0, 0.35, 0.4);
        // 体のまわりを回るルーンの石
        const runes = [0, 1, 2, 3, 4].map(() => {
          const g = grp(root);
          g.userData.nb = true;
          xt(g, GL, [0, 0, 0], [0, 1, 0], 0.05, 0.012);
          return g;
        });
        anim.push(() => {
          const t = S.t;
          // 滑空: 体を前へ倒し、剣を前へ構える。脚はうしろへ流す
          fig.rotation.z = -0.62 - S.climb * 0.18 + Math.sin(t * 0.8) * 0.03;
          fig.rotation.x = S.turn * 0.25;
          hd.rotation.z = 0.5 + Math.sin(t * 0.9) * 0.03;
          ar.sh.rotation.set(0.1, 0, 1.2 + Math.sin(t * 1.1) * 0.04);
          ar.el.rotation.z = -0.85;
          sw2.rotation.set(0.12, 0, 0.75 + Math.sin(t * 1.1 + 0.5) * 0.03);
          al.sh.rotation.set(-0.15, 0, 1.0 + Math.sin(t * 1.3 + 1) * 0.05);
          al.el.rotation.z = -0.45;
          for (const [hip, kn, , sg] of legs) {
            hip.rotation.z = -0.1 + sg * 0.1 + Math.sin(t * 1.2 + sg) * 0.04;
            kn.rotation.z = -0.35 - sg * 0.1;
          }
          core.scale.y = 0.014 + Math.sin(t * 5) * 0.003;
          oh.scale.setScalar(0.32 + Math.sin(t * 4) * 0.06);
          rr.forEach((o, k) => (o.rotation.x = t * (k ? -2.2 : 1.6)));
          mc1.rotation.x = t * 0.9;
          mc2.rotation.x = -t * 1.4;
          runes.forEach((g, k) => {
            const a = t * 1.1 + k * 1.2566;
            g.position.set(-0.05 + Math.cos(a) * 0.28, 0.62 + Math.sin(t * 1.7 + k) * 0.08, Math.sin(a) * 0.3);
            g.rotation.y = t * 2 + k;
          });
        });
      },
      // グランピーク・ギガス(Lv8): 雪をかぶった峰を背負う岩の巨人。体を回って登るヘアピンの山道(白線・ガードレール・走る自転車の光)、
      // 頭の主峰の山頂の旗とのろし、等高線の光の輪、腰をめぐる雲海
      peakGiant() {
        const { hd, arms, MR } = BUILD.golem();
        S.w = 1.1;
        const SN = PM({ color: lin(0xf4f8ff), roughness: 0.45, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.3, sheen: 0.5, emissive: glow, emissiveIntensity: 0.05 }); // 雪
        const AS = PM({ color: lin(0x34363c), roughness: 0.85, metalness: 0.05, side: THREE.DoubleSide }); // 山道
        const CLD = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, transparent: true, opacity: 0.6, depthWrite: false }); // 雲
        const cone = G("pk:cone", () => new THREE.ConeGeometry(1, 1, 7, 3).translate(0, 0.5, 0));
        // 峰: 岩の円すいの上の方に、雪の円すいをかぶせる
        const peak = (par, x, y, z, r, h, tilt = 0) => {
          const g = grp(par, x, y, z);
          g.rotation.set(tilt * 0.5, (x * 31 + z * 17) % 3, tilt);
          add(cone, MR, 0, 0, 0, 0, 0, 0, r, h, r, g);
          add(cone, SN, 0, h * 0.56, 0, 0, 0, 0, r * 0.47, h * 0.45, r * 0.47, g);
          return g;
        };
        mirror(root, (g) => {
          peak(g, -0.02, 0.84, 0.3, 0.11, 0.34, -0.3);
          peak(g, -0.11, 0.83, 0.22, 0.08, 0.24, -0.12);
          peak(g, 0.07, 0.84, 0.25, 0.065, 0.17, -0.38);
          peak(g, -0.17, 0.72, 0.1, 0.1, 0.3, 0.15); // 背中の峰
          peak(g, -0.21, 0.55, 0.08, 0.07, 0.2, 0.3);
        });
        // 頭の主峰と、山頂の旗・のろし
        peak(hd, -0.03, 0.05, 0, 0.1, 0.36, 0.06);
        const fl = grp(hd, -0.015, 0.4, 0);
        fl.userData.nb = true;
        add(cylG, M2, 0, 0.09, 0, 0, 0, 0, 0.006, 0.19, 0.006, fl);
        const FLG = PM({ color: glow, emissive: glow, emissiveIntensity: 0.9, side: THREE.DoubleSide, roughness: 0.6 });
        const flag = sheet(10, 4, (u, v, t, out) => {
          out[0] = -u * 0.16;
          out[1] = 0.18 - v * 0.075 + Math.sin(t * 6 - u * 5) * 0.01 * u;
          out[2] = Math.sin(t * 5 - u * 6) * 0.025 * u;
        });
        add(flag.g, FLG, 0, 0, 0, 0, 0, 0, 1, 1, 1, fl);
        anim.push(() => flag.upd(S.t));
        const bc = add(sph, GL, 0, 0.2, 0, 0, 0, 0, 0.016, 0.016, 0.016, fl);
        const bh = halo(fl, 0, 0.2, 0, 0.35, 0.8);
        // ヘアピンの山道: 体のまわりを2周半まわって登る。路面・白い中央線・光るふち・ガードレールの柱
        const TURN = 2.4, hel = (u, dr = 0) => {
          const a = u * TURN * 6.2832 + 0.4, r = 0.34 + 0.03 * Math.sin(u * 9) + dr, y = 0.26 + u * 0.56;
          return [Math.cos(a) * r, y, Math.sin(a) * r * 1.08];
        };
        const radial = (u) => {
          const a = u * TURN * 6.2832 + 0.4;
          return [Math.cos(a), -0.18, Math.sin(a) * 1.08];
        };
        add(ribbon("pkroad", (u) => [hel(u), radial(u)], 160, 0.075), AS, 0, 0, 0);
        const edge = (dr, key) => sw(Array.from({ length: 49 }, (_, i) => hel(i / 48, dr)), (u) => 0.0035, { nv: 6, nu: 400 }, key);
        add(edge(0.038, "pke1"), GL, 0, 0, 0);
        add(edge(-0.038, "pke2"), GL, 0, 0, 0);
        add(G("pkdash", () => merge(Array.from({ length: 70 }, (_, i) => {
          const u = (i + 0.5) / 70, p = hel(u), q = hel(Math.min(1, u + 0.004));
          return [boxG, bas([p[0], p[1] + 0.003, p[2]], [q[0] - p[0], q[1] - p[1], q[2] - p[2]], [0, 1, 0], 0.016, 0.003, 0.005)];
        }))), LT(0xffffff, 1.2), 0, 0, 0);
        add(G("pkpost", () => merge(Array.from({ length: 46 }, (_, i) => {
          const p = hel((i + 0.3) / 46, 0.046);
          return [cylG, new THREE.Matrix4().makeScale(0.004, 0.028, 0.004).setPosition(p[0], p[1] + 0.012, p[2])];
        }))), M3, 0, 0, 0);
        // 山道を登っていく自転車の光(白い前照灯と赤い尾灯)
        const riders = [0, 1, 2].map((k) => {
          const g = grp(root);
          g.userData.nb = true;
          glowC(g, 0, 0, 0, 0.08, lin(0xfff4d0).multiplyScalar(1.5), 0.9);
          const tl = glowC(g, 0, 0, 0, 0.06, lin(0xff3040).multiplyScalar(1.5), 0.9);
          return [g, tl, k / 3];
        });
        // 等高線の光の輪(高さごとに3本、ゆっくり回る)と、腰をめぐる雲海
        const cont = [0.36, 0.56, 0.76].map((y, k) => {
          const o = add(annulus(0.92), RN, -0.02, y, 0, 0, 0, 0, 0.5 - k * 0.04, 1, 0.52 - k * 0.04);
          o.userData.nb = true;
          return o;
        });
        const clouds = Array.from({ length: 9 }, (_, k) => {
          const o = add(sph, CLD, 0, 0, 0, 0, 0, 0, 0.1 + rnd(k) * 0.06, 0.04 + rnd(k + 3) * 0.02, 0.08 + rnd(k + 5) * 0.05);
          o.userData.nb = true;
          o.castShadow = false;
          return o;
        });
        // こぶしの上の雪
        for (const [, f] of arms) add(hemi, SN, 0.0, 0.08, 0, 0, 0, 0.2, 0.11, 0.05, 0.1, f);
        anim.push(() => {
          const t = S.t;
          bc.scale.setScalar(0.016 + Math.sin(t * 6) * 0.004);
          bh.scale.setScalar(0.35 + Math.sin(t * 6) * 0.08);
          for (const [g, tl, u0] of riders) {
            const u = (t * 0.05 + u0) % 1, p = hel(u), q = hel(Math.max(0, u - 0.012));
            g.position.set(p[0], p[1] + 0.02, p[2]);
            tl.position.set(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
          }
          cont.forEach((o, k) => (o.rotation.y = t * (k % 2 ? -0.25 : 0.3)));
          clouds.forEach((o, k) => {
            const a = (k / 9) * 6.2832 + t * 0.12;
            o.position.set(Math.cos(a) * (0.42 + (k % 3) * 0.05), 0.3 + (k % 2) * 0.05 + Math.sin(t * 0.8 + k) * 0.015, Math.sin(a) * (0.44 + (k % 3) * 0.05));
          });
        });
      },
      // ミッドナイト・ランタン・レイス(Lv8): 反射材の帯が光る、ぼろぼろの外套の亡霊。前を照らす大きなヘッドライトの灯籠を鎖で下げ、
      // フードの奥に赤いテールライトの目。背中には幽霊の車輪が2つ回り、まわりを赤と白の灯がめぐる
      lanternWraith() {
        S.w = 1.6;
        S.lift = 0.04;
        const fig = grp(root);
        fig.rotation.z = -0.18;
        const CM = PM({ color: base.clone().multiplyScalar(0.3).lerp(lin(0x0a0e1a), 0.6), map: tex("cloth", 3, 1), bumpMap: tex("cloth", 3, 1), bumpScale: 0.004, side: THREE.DoubleSide, roughness: 0.82, metalness: 0.05, sheen: 0.5, sheenColor: glow, emissive: glow, emissiveIntensity: 0.9, emissiveMap: tex("clothE", 3, 1) });
        const RF = PM({ color: lin(0xdfe4ea), metalness: 0.5, roughness: 0.25, clearcoat: 1, emissive: lin(0xe8f2ff), emissiveIntensity: 0.7 }); // 反射材
        const RED = LT(0xff2038, 1.8), WL = LT(0xfff2d0, 1.6);
        const BEAM = LT(0xfff0c0, 0.5, Object.assign({ opacity: 0.14 }, ADD));
        const GW = LT(0xffffff, 1, Object.assign({ opacity: 0.55 }, ADD));
        GW.color.copy(glow).multiplyScalar(1.3);
        // 外套(長く、先は細く後ろへ流れる)・暗い胴・2段の肩ケープ
        robe(fig, CM, 0.8, 0.74, 0.12, 0.27, 0.42, 7, 0.75);
        add(sw([[0, 0.62, 0], [0, 0.74, 0], [0, 0.86, 0]], [0.09, 0.11, 0.09], { nv: 20, ey: 0.8 }), BK, 0, 0, 0, 0, 0, 0, 1, 1, 1, fig);
        add(sw([[0, 0.93, 0], [0, 0.87, 0], [0, 0.79, 0]], [0.05, 0.17, 0.21], { nv: 24, nu: 14 }), CM, 0, 0, 0, 0, 0, 0, 1, 1, 1, fig);
        add(sw([[0, 0.86, 0], [0, 0.79, 0], [0, 0.7, 0]], [0.13, 0.21, 0.25], { nv: 24, nu: 14 }), CM, 0, 0, 0, 0, 0, 0, 1, 1, 1, fig);
        // 反射材の帯: ケープのふち2本・たすき・腰
        add(tor(0.05), RF, 0, 0.795, 0, Math.PI / 2, 0, 0, 0.205, 0.205, 0.205, fig);
        add(tor(0.05), RF, 0, 0.705, 0, Math.PI / 2, 0, 0, 0.245, 0.245, 0.245, fig);
        add(sw([[0.05, 0.86, 0.1], [0.1, 0.78, 0.04], [0.11, 0.69, -0.04], [0.06, 0.6, -0.1]], [0.012, 0.012, 0.012, 0.012], { nv: 8, ez: 0.35 }), RF, 0, 0, 0, 0, 0, 0, 1, 1, 1, fig);
        add(tor(0.06), RF, 0, 0.58, 0, Math.PI / 2, 0, 0, 0.12, 0.12, 0.12, fig);
        // フード: 中は暗く、赤いテールライトの目がひとつ。フードのふちに反射材
        const hd = head(grp(fig, 0.01, 0.96, 0));
        add(G("whood", () => new THREE.SphereGeometry(1, 28, 16, Math.PI + 0.9, Math.PI * 2 - 1.8, 0, Math.PI * 0.66)), CM, -0.012, 0, 0, 0, 0, 0, 0.105, 0.115, 0.1, hd);
        add(sw([[-0.04, 0.06, 0], [-0.13, 0.08, 0], [-0.24, 0.02, 0], [-0.3, -0.07, 0]], [0.075, 0.05, 0.025, 0.004], { nv: 14 }, "whoodtip"), CM, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
        add(sph, BK, 0.02, -0.01, 0, 0, 0, 0, 0.085, 0.09, 0.08, hd);
        add(tor(0.08), RF, 0.05, -0.005, 0, 0, Math.PI / 2, 0, 0.09, 0.1, 0.092, hd);
        const eyeR = add(sph, RED, 0.075, 0.0, 0, 0, 0, 0, 0.022, 0.03, 0.03, hd);
        const eyeH = glowC(hd, 0.1, 0, 0, 0.3, lin(0xff2040).multiplyScalar(1.4), 0.85);
        // 細い腕(そで口が広い)
        const arm = (sg, rz) => {
          const sh = grp(fig, 0, 0.82, sg * 0.16);
          sh.rotation.set(0.3 * sg, 0, rz);
          add(sw([[0, 0, 0], [0.08, -0.05, 0], [0.2, -0.05, 0]], [0.04, 0.05, 0.08], { nv: 18 }), CM, 0, 0, 0, 0, 0, 0, 1, 1, 1, sh);
          add(tor(0.08), RF, 0.2, -0.05, 0, 0, Math.PI / 2, 0, 0.075, 0.075, 0.075, sh);
          add(sph, BK, 0.19, -0.05, 0, 0, 0, 0, 0.015, 0.065, 0.065, sh);
          for (let k = 0; k < 4; k++) put(hornG(0.14, -0.6), M3, [0.215, -0.045, (k - 1.5) * 0.014], [1, -0.2, (k - 1.5) * 0.2], [0, 1, 0], 0.07, 0.07, 0.07, sh);
          return sh;
        };
        const ar = arm(1, 0.35), al = arm(-1, 0.6);
        // 灯籠: 鎖の先に、前を照らす大きなヘッドライト(本体・レンズ・ふち・放熱ひれ・取り付け金具)と光の筋
        const lc = grp(ar, 0.23, -0.05, 0);
        lc.userData.nb = true;
        add(chainG("lchain", [[0, 0, 0], [0.005, -0.05, 0], [0, -0.1, 0], [0, -0.15, 0]], 0.009), M2, 0, 0, 0, 0, 0, 0, 1, 1, 1, lc);
        const lamp = grp(lc, 0, -0.2, 0);
        add(cylG, M2, 0, 0, 0, 0, 0, Math.PI / 2, 0.06, 0.13, 0.06, lamp);
        add(G("lfins", () => merge(Array.from({ length: 7 }, (_, k) => [boxG, new THREE.Matrix4().makeScale(0.008, 0.03, 0.1).setPosition(-0.05 + k * 0.016, 0.06, 0)]))), M2, 0, 0, 0, 0, 0, 0, 1, 1, 1, lamp);
        add(tor(0.14), M1, 0.068, 0, 0, 0, Math.PI / 2, 0, 0.064, 0.064, 0.064, lamp);
        add(sph, WL, 0.07, 0, 0, 0, 0, 0, 0.018, 0.055, 0.055, lamp);
        add(tor(0.12), RF, -0.07, 0, 0, 0, Math.PI / 2, 0, 0.05, 0.05, 0.05, lamp);
        add(boxG, M2, 0, 0.055, 0, 0, 0, 0, 0.02, 0.05, 0.03, lamp);
        const beam = add(G("lbeam", () => new THREE.ConeGeometry(1, 1, 28, 1, true).rotateZ(Math.PI / 2).translate(0.5, 0, 0)), BEAM, 0.07, 0, 0, 0, 0, 0, 0.5, 0.17, 0.17, lamp);
        const lh = glowC(lamp, 0.09, 0, 0, 0.5, lin(0xfff2d0).multiplyScalar(1.3), 0.9);
        // 左手の上に浮かぶ小さな尾灯の玉
        const orbL = grp(al, 0.25, -0.02, 0);
        add(sph, RED, 0, 0.05, 0, 0, 0, 0, 0.025, 0.025, 0.025, orbL);
        glowC(orbL, 0, 0.05, 0, 0.25, lin(0xff3040).multiplyScalar(1.3), 0.8);
        // 背中の幽霊の車輪(2つ、逆向きに回る)
        const wheels = [[-0.16, 0.86, 0.1, 0.26], [-0.2, 0.66, -0.1, 0.2]].map(([x, y, z, r], k) => {
          const g = grp(fig, x, y, z);
          g.rotation.y = Math.PI / 2 + (k ? -0.4 : 0.4);
          g.userData.nb = true;
          const w = add(wheelG(20), GW, 0, 0, 0, 0, 0, 0, r, r, r, g);
          add(tor(0.06), RF, 0, 0, 0, 0, 0, 0, r * 0.98, r * 0.98, r * 0.98, g);
          halo(g, 0, 0, 0, r * 3, 0.25);
          return w;
        });
        // まわりをめぐる赤と白の灯(尾灯と前照灯)
        const wisps = [0, 1, 2, 3, 4, 5].map((k) => {
          const g = grp(root);
          g.userData.nb = true;
          add(sph, k % 2 ? RED : WL, 0, 0, 0, 0, 0, 0, 0.018, 0.018, 0.018, g);
          glowC(g, 0, 0, 0, 0.2, k % 2 ? lin(0xff3040).multiplyScalar(1.3) : lin(0xfff2d0).multiplyScalar(1.3), 0.8);
          return g;
        });
        anim.push(() => {
          const t = S.t;
          fig.rotation.z = -0.18 - S.climb * 0.12;
          hd.rotation.y = Math.sin(t * 0.7) * 0.2 + S.turn * 0.3;
          hd.rotation.z = Math.sin(t * 1.1) * 0.05 + 0.08;
          ar.rotation.z = 0.35 + Math.sin(t * 1.3) * 0.06;
          al.rotation.z = 0.6 + Math.sin(t * 1.5 + 1) * 0.1;
          // 灯籠は鎖の先でゆれる。光はちらつく
          lc.rotation.z = -0.35 + Math.sin(t * 1.9) * 0.18 + S.climb * 0.2;
          lc.rotation.x = Math.sin(t * 1.4) * 0.12;
          const fk = 0.9 + Math.sin(t * 13) * 0.05 + Math.sin(t * 7.3) * 0.05;
          lh.scale.setScalar(0.5 * fk);
          beam.scale.set(0.5, 0.17 * fk, 0.17 * fk);
          eyeR.scale.set(0.022, 0.03 * (Math.sin(t * 0.9) > 0.97 ? 0.2 : 1), 0.03);
          eyeH.scale.setScalar(0.3 + Math.sin(t * 3) * 0.04);
          orbL.position.y = -0.02 + Math.sin(t * 2.2) * 0.02;
          wheels.forEach((w, k) => (w.rotation.z = t * (k ? -1.6 : 1.1)));
          wisps.forEach((g, k) => g.position.set(Math.cos(t * 0.9 + k * 1.047) * 0.45, 0.5 + Math.sin(t * 1.6 + k * 1.7) * 0.25, Math.sin(t * 0.9 + k * 1.047) * 0.45));
        });
      },
      // クロノ・トライアル・ゼファー(Lv9): 空力の鎧の時計じかけの騎士。後ろへのびる涙の形のヘルメット・ディスクホイールの盾・
      // 長いエアロの槍・背中の大時計(針が回る)。低い前傾の姿勢で滑空し、後ろに光の筋を引く
      chronoKnight() {
        const { fig, hd, ar, al, legs } = BUILD.knight({ noSword: true, noShield: true, noPlume: true, capeLen: 0.7, capeW: 0.75 });
        S.w = 2.6;
        M1.color.copy(lin(0xc6d2de));
        const AE = PM({ color: lin(0xeef3f8), metalness: 0.9, roughness: 0.1, clearcoat: 1, clearcoatRoughness: 0.04, emissive: glow, emissiveIntensity: 0.05 }); // つやのある空力カウル
        const DK = PM({ color: lin(0x1a2230), metalness: 0.7, roughness: 0.3, clearcoat: 0.8 });
        // 涙の形のエアロヘルメット・光るバイザー・ストップウォッチの竜頭
        add(sw([[0.07, -0.005, 0], [0.0, 0.035, 0], [-0.13, 0.02, 0], [-0.28, -0.035, 0]], [0.072, 0.092, 0.06, 0.006], { nv: 22, ez: 0.92 }, "aeroH"), AE, 0, 0.012, 0, 0, 0, 0, 1, 1, 1, hd);
        add(sw([[0.075, -0.0, 0], [0.0, 0.038, 0], [-0.13, 0.023, 0], [-0.28, -0.032, 0]], [0.0025, 0.0025, 0.0025, 0.0025], { nv: 6 }, "aeroL"), GL, 0, 0.012, 0, 0, 0, 0, 1, 1, 1, hd);
        add(G("cvisor", () => new THREE.SphereGeometry(1, 24, 10, Math.PI - 0.9, 1.8, Math.PI * 0.38, Math.PI * 0.24)), LT(0xffffff, 1, { side: THREE.DoubleSide }), 0.005, 0.0, 0, 0, 0, 0, 0.088, 0.088, 0.088, hd).material.color.copy(glow).multiplyScalar(1.6);
        add(cylG, M2, -0.01, 0.12, 0, 0, 0, 0, 0.014, 0.03, 0.014, hd);
        add(sph, GL, -0.01, 0.14, 0, 0, 0, 0, 0.016, 0.01, 0.016, hd);
        // 肩・腕・すねの空力のひれ(後ろへ流れる)
        const finG = ext("cfin", [[0.06, 0], [0.01, 0.045], [-0.2, 0.025], [-0.26, -0.005], [-0.06, -0.035]], 0.008, 0.006);
        mirror(fig, (g) => {
          put(finG, AE, [0.0, 0.875, 0.2], [1, 0.05, 0], [0, 1, 0.5], 1, 1, 1, g);
          put(finG, DK, [-0.02, 0.84, 0.22], [1, -0.1, 0], [0, 1, 0.7], 0.8, 0.8, 0.8, g);
          add(sw([[0.08, 0.86, 0.2], [-0.2, 0.89, 0.22]], [0.003, 0.003], { nv: 6 }), GL, 0, 0, 0, 0, 0, 0, 1, 1, 1, g);
        });
        for (const [hip, kn] of legs) {
          put(finG, AE, [0.03, -0.12, 0], [-0.1, -1, 0], [1, 0, 0], 0.7, 0.7, 0.7, kn);
          put(finG, AE, [0.04, -0.08, 0], [0.1, -1, 0], [1, 0, 0], 0.7, 0.7, 0.7, hip);
        }
        // 胸の時計の文字盤
        add(annulus(0.8), RN, 0.105, 0.735, 0, 0, 0, Math.PI / 2, 0.07, 0.07, 0.07, fig);
        // 背中の大時計: ふち・目盛り(12と60)・回る針2本・逆に回る魔法陣・振り子のような光
        const ck = grp(fig, -0.22, 0.86, 0);
        ck.rotation.y = Math.PI / 2;
        ck.userData.nb = true;
        add(tor(0.05), AE, 0, 0, 0, 0, 0, 0, 0.32, 0.32, 0.32, ck);
        add(tor(0.03), GL, 0, 0, 0.012, 0, 0, 0, 0.295, 0.295, 0.295, ck);
        add(G("ctick", () => merge(Array.from({ length: 72 }, (_, k) => {
          const big = k < 12, a = ((big ? k * 5 : k - 12) / 60) * 6.2832, r = big ? 0.255 : 0.275;
          return [boxG, new THREE.Matrix4().makeRotationZ(a).multiply(new THREE.Matrix4().makeScale(big ? 0.012 : 0.004, big ? 0.05 : 0.016, 0.006).setPosition(0, r, 0))];
        }))), GL, 0, 0, 0.01, 0, 0, 0, 1, 1, 1, ck);
        const rn = add(annulus(0.76), RN, 0, 0, 0.004, Math.PI / 2, 0, 0, 0.23, 0.23, 0.23, ck);
        const handM = grp(ck, 0, 0, 0.02), handH = grp(ck, 0, 0, 0.026);
        add(ext("chm", [[-0.012, -0.03], [0.012, -0.03], [0.006, 0.22], [0, 0.245], [-0.006, 0.22]], 0.004, 0.002), AE, 0, 0, 0, 0, 0, 0, 1, 1, 1, handM);
        add(ext("chh", [[-0.016, -0.025], [0.016, -0.025], [0.01, 0.14], [0, 0.17], [-0.01, 0.14]], 0.004, 0.002), M2, 0, 0, 0, 0, 0, 0, 1, 1, 1, handH);
        add(sph, GL, 0, 0, 0.03, 0, 0, 0, 0.022, 0.022, 0.012, ck);
        halo(ck, 0, 0, 0, 1.0, 0.3);
        // 左腕: ディスクホイールの盾(回る)
        const shd = grp(al.el, 0.1, -0.02, 0.09);
        shd.rotation.set(0.15, 0, 1.25);
        const disc = grp(shd);
        add(cylG, AE, 0, 0, 0, Math.PI / 2, 0, 0, 0.2, 0.018, 0.2, disc);
        add(sph, GE, 0, 0, 0, 0, 0, 0, 0.18, 0.18, 0.022, disc);
        add(tor(0.06), DK, 0, 0, 0, 0, 0, 0, 0.205, 0.205, 0.205, disc);
        add(tor(0.05), GL, 0, 0, 0.012, 0, 0, 0, 0.15, 0.15, 0.15, disc);
        for (let k = 0; k < 3; k++) add(boxG, GL, Math.cos(k * 2.094) * 0.09, Math.sin(k * 2.094) * 0.09, 0.024, 0, 0, k * 2.094, 0.012, 0.11, 0.003, disc).rotation.z = k * 2.094 + Math.PI / 2;
        add(sph, M2, 0, 0, 0, 0, 0, 0, 0.03, 0.03, 0.035, disc);
        // 右腕: エアロの槍(細長い流線形・光る筋・ハンドルのような握り)
        const ln = grp(ar.el, 0.18, -0.01, 0);
        ln.userData.nb = true;
        add(sw([[-0.12, 0, 0], [0.1, 0, 0], [0.5, 0, 0], [0.86, 0, 0], [1.0, 0, 0]], [0.012, 0.03, 0.026, 0.012, 0.001], { nv: 16, ez: 0.6 }, "clance"), AE, 0, 0, 0, 0, 0, 0, 1, 1, 1, ln);
        add(sw([[0.12, 0.024, 0], [0.5, 0.021, 0], [0.86, 0.01, 0]], [0.003, 0.003, 0.002], { nv: 6 }, "clanceL"), GL, 0, 0, 0, 0, 0, 0, 1, 1, 1, ln);
        for (const sz of [-1, 1]) add(sw([[0.05, 0, 0], [0.06, 0, sz * 0.05], [0.12, 0.0, sz * 0.06]], [0.008, 0.008, 0.008], { nv: 8 }), DK, 0, 0, 0, 0, 0, 0, 1, 1, 1, ln);
        halo(ln, 1.0, 0, 0, 0.3, 0.6);
        // 後ろに引く光の筋と、まわりをめぐる時の欠片
        const trails = [0, 1, 2, 3, 4].map((k) => {
          const o = add(boxG, GL, -0.4, 0.45 + k * 0.1, (k - 2) * 0.06, 0, 0, 0, 0.5, 0.004, 0.004);
          o.userData.nb = true;
          return o;
        });
        const shards = [0, 1, 2, 3, 4, 5].map(() => {
          const g = grp(root);
          g.userData.nb = true;
          add(boxG, GL, 0, 0, 0, 0, 0, 0, 0.008, 0.04, 0.008, g);
          return g;
        });
        anim.push(() => {
          const t = S.t;
          // タイムトライアルの低い前傾: 槍を前へ構え、盾は体の横
          fig.rotation.z = -0.68 - S.climb * 0.15 + Math.sin(t * 0.9) * 0.02;
          fig.rotation.x = S.turn * 0.2;
          hd.rotation.z = 0.55 + Math.sin(t * 0.8) * 0.02;
          ar.sh.rotation.set(0.05, 0, 1.3);
          ar.el.rotation.z = -0.55;
          ln.rotation.set(0, 0, 0.65 + Math.sin(t * 1.2) * 0.02);
          al.sh.rotation.set(0.25, 0, 1.0 + Math.sin(t * 1.3) * 0.04);
          al.el.rotation.z = 0.2;
          for (const [hip, kn, , sg] of legs) {
            hip.rotation.z = -0.25 + sg * 0.12 + Math.sin(t * 2 + sg) * 0.03;
            kn.rotation.z = -0.55 - sg * 0.1;
          }
          disc.rotation.z = t * 4;
          handM.rotation.z = -t * 1.2;
          handH.rotation.z = -t * 0.1;
          rn.rotation.y = t * 0.8;
          trails.forEach((o, k) => {
            const f = (t * 1.6 + k * 0.37) % 1;
            o.scale.x = 0.12 + f * 0.3;
            o.position.x = -0.2 - f * 0.2;
          });
          shards.forEach((g, k) => {
            const a = t * 1.4 + k * 1.047;
            g.position.set(-0.05 + Math.cos(a) * 0.32, 0.6 + Math.sin(t * 2 + k) * 0.12, Math.sin(a) * 0.32);
            g.rotation.set(t * 2 + k, t, k);
          });
        });
      },
      // ボルテックス・スプリント・ライノ(Lv10): 板金の鎧の雷のサイ。鼻の上の大きな角(光る溝)・背中の鎧の段と稲妻のとさか・
      // ひざで回る車輪の輪・体を走る稲妻
      voltRhino() {
        const { bd, hd, legs, BP, BR } = BUILD.beast();
        S.w = 6.4;
        const HN = PM({ color: lin(dark ? 0x3a3044 : 0xb8aa8c), metalness: 0.25, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.1, emissive: glow, emissiveIntensity: 0.08 }); // 角
        const ZAP = LT(0xffffff, 1);
        ZAP.color.copy(glow).lerp(lin(0xffffff), 0.5).multiplyScalar(1.8);
        // 太い鼻づらと、大小2本の角
        add(sph, M1, 0.25, 0.05, 0, 0, 0, 0.1, 0.11, 0.08, 0.085, hd);
        put(hornG(0.3, 0.95, 0.04), HN, [0.29, 0.08, 0], [0.5, 0.86, 0], [-1, 0, 0], 0.34, 0.34, 0.26, hd);
        put(hornG(0.03, 0.95), GL, [0.3, 0.1, 0.012], [0.5, 0.86, 0], [-1, 0, 0], 0.28, 0.28, 0.03, hd);
        put(hornG(0.25, 0.7), HN, [0.2, 0.12, 0], [0.35, 1, 0], [-1, 0, 0], 0.15, 0.15, 0.12, hd);
        halo(hd, 0.42, 0.3, 0, 0.35, 0.6);
        // 背中の鎧の段(重なる板と光る筋)・わき腹のよろい・肩当て
        for (let k = 0; k < 6; k++) {
          const x = 0.24 - k * 0.11, [cy, r] = atX(BP, BR, x);
          add(hemi, M2, x, cy + r * 0.72, 0, 0, 0, 0.25, 0.085, 0.055, r * 1.05, bd);
          add(hemi, GE, x - 0.02, cy + r * 0.78, 0, 0, 0, 0.25, 0.06, 0.04, r * 0.7, bd);
        }
        mirror(bd, (g) => {
          for (let k = 0; k < 4; k++) {
            const x = 0.16 - k * 0.13, [cy, r] = atX(BP, BR, x);
            add(hemi, M2, x, cy - r * 0.1, r * 0.72, -1.3, 0, 0.2, 0.08, 0.04, r * 0.7, g);
          }
          add(hemi, GE, 0.2, 0.68, 0.11, 0.8, 0, 0, 0.13, 0.06, 0.12, g);
        });
        // 稲妻のとさか(背中にならぶ、ぎざぎざの光る板)
        add(G("rcrest", () => merge(Array.from({ length: 6 }, (_, k) => {
          const x = 0.2 - k * 0.1, [cy, r] = atX(BP, BR, x), h = 0.07 + 0.04 * Math.sin((k / 5) * Math.PI);
          return [ext("zz", [[0, 0], [0.03, 0.4], [-0.01, 0.4], [0.03, 1], [-0.06, 0.35], [-0.02, 0.35], [-0.05, 0]], 0.06, 0.02), bas([x, cy + r * 0.92, 0], [1, 0, 0], [0, 1, 0], 0.6, h, 0.25)];
        }))), GL, 0, 0, 0, 0, 0, 0, 1, 1, 1, bd);
        // ひざで回る車輪の輪
        const wh = [];
        for (const [, kn] of legs) {
          const g = grp(kn, 0, -0.1, 0);
          wh.push(add(wheelG(10), M2, 0, 0, 0, 0, 0, 0, 0.065, 0.065, 0.065, g));
          add(tor(0.08), GL, 0, 0, 0, 0, 0, 0, 0.066, 0.066, 0.066, g);
        }
        // 体を走る稲妻(ときどき光る)
        const bolts = [0, 1, 2, 3, 4].map((k) => {
          const g = grp(bd, 0.3 - k * 0.15, 0.6, 0);
          g.userData.nb = true;
          add(boltG(k, 0.3), ZAP, 0, 0, 0, 0, 0, 0, 1, 1, 1, g);
          return g;
        });
        const hz = glowC(bd, 0.45, 0.82, 0, 0.5, glow.clone().multiplyScalar(1.4), 0.6);
        anim.push(() => {
          const t = S.t;
          wh.forEach((w) => (w.rotation.z = -t * 14));
          bolts.forEach((g, k) => {
            const n = Math.floor(t * 9 + k * 2.3), on = hash(n * 13 + k) > 0.45;
            g.visible = on;
            if (on) g.rotation.set(hash(n) * 6.28, hash(n + 3) * 6.28, hash(n + 7) * 6.28);
          });
          hz.scale.setScalar(0.4 + Math.max(0, Math.sin(t * 7)) * 0.3);
        });
      },
      // ヘリオス・サミット・ドラゴン(伝説 Lv12): 金の鎧の太陽の竜。膜の翼2組の上に光の羽の大翼を重ねた3組の翼・
      // 頭に山の峰の水晶の冠・背中に光線の伸びる太陽の円盤・体を巻く等高線の輪・まわりをめぐる光の粒
      heliosDragon() {
        const { hh, nk, tl, BP, BR } = BUILD.dragon();
        S.w = 3.6;
        const AU = PM({ color: lin(dark ? 0x8a6ab0 : 0xf2c650), map: pt, bumpMap: pt, bumpScale: 0.003, metalness: 1, roughness: 0.16, clearcoat: 0.9, clearcoatRoughness: 0.1, emissive: glow, emissiveIntensity: 0.12 }); // 金
        const CRY = PM({ color: glow.clone().lerp(lin(0xffffff), 0.5), emissive: glow, emissiveIntensity: 0.55, roughness: 0.04, metalness: 0.1, clearcoat: 1, flatShading: true, transparent: true, opacity: 0.88 }); // 水晶
        const FL = PM({ color: glow.clone().lerp(lin(0xffffff), 0.6), map: tex("feather"), side: THREE.DoubleSide, emissive: glow, emissiveIntensity: 0.9, roughness: 0.4, transparent: true, opacity: 0.9 }); // 光の羽
        const FL2 = PM({ color: lin(0xffffff), map: tex("feather"), side: THREE.DoubleSide, emissive: glow, emissiveIntensity: 0.5, roughness: 0.4 });
        // 3組目の翼: 光の羽の大きな翼を、膜の翼の上に重ねる
        featherWing(root, 0.0, 0.7, 0.07, 1.2, { dih: 0.5, ph: 0.4, amp: 0.8, ft: FL, ft2: FL2 });
        // 金の鎧: 胸・わき腹の板を何枚も重ね、肩(翼の付け根)に大きな肩当て
        mirror(root, (g) => {
          for (let k = 0; k < 4; k++) {
            const x = 0.28 - k * 0.15, [cy, r] = atX(BP, BR, x);
            add(hemi, AU, x, cy - r * 0.05, r * 0.82, -1.25, 0, 0.25, 0.1, 0.035, r * 0.75, g);
            add(hemi, GE, x - 0.03, cy - r * 0.2, r * 0.8, -1.35, 0, 0.25, 0.07, 0.03, r * 0.5, g);
          }
          add(hemi, AU, 0.12, 0.68, 0.1, 0.9, 0, 0, 0.13, 0.07, 0.12, g);
          put(hornG(0.25, 0.5), AU, [0.1, 0.72, 0.15], [-0.4, 0.8, 0.5], [0, 1, 0], 0.18, 0.18, 0.18, g);
        });
        // 体を巻く等高線の輪(光る紋様)
        const cont = [0.22, 0.02, -0.18].map((x, k) => {
          const [cy, r] = atX(BP, BR, x);
          const o = add(annulus(0.86), RN, x, cy, 0, 0, 0, Math.PI / 2, r * 1.45, r * 1.45, r * 1.45);
          o.userData.nb = true;
          return o;
        });
        // 頭: 金の額当てと、山の峰の水晶の冠
        add(tor(0.2), AU, 0.03, 0.05, 0, Math.PI / 2, 0, 0.2, 0.075, 0.075, 0.075, hh);
        for (let k = 0; k < 5; k++) {
          const z = (k - 2) * 0.03, l = 0.2 - Math.abs(k - 2) * 0.045;
          xt(hh, CRY, [-0.02 - Math.abs(k - 2) * 0.01, 0.08, z], [-0.55, 1, z * 6], l, 0.016 - Math.abs(k - 2) * 0.002);
        }
        halo(hh, -0.04, 0.2, 0, 0.4, 0.6);
        // 首すじの金の板
        nk.js.forEach((j, k) => add(hemi, AU, 0.03, 0.05, 0, 0, 0, -0.2, 0.04, 0.03, 0.06 - k * 0.004, j));
        // 背中の太陽の円盤: 光る輪・逆に回る魔法陣・長短の光線・外の金の炎の歯
        const sd = grp(root, -0.12, 0.98, 0);
        sd.rotation.y = Math.PI / 2;
        sd.userData.nb = true;
        add(tor(0.04), GL, 0, 0, 0, 0, 0, 0, 0.42, 0.42, 0.42, sd);
        add(tor(0.025), AU, 0, 0, -0.01, 0, 0, 0, 0.47, 0.47, 0.47, sd);
        const sr = add(annulus(0.8), RN, 0, 0, 0, Math.PI / 2, 0, 0, 0.4, 0.4, 0.4, sd);
        const rays = grp(sd);
        add(G("hrays", () => merge(Array.from({ length: 16 }, (_, k) => {
          const a = (k / 16) * 6.2832, l = k % 2 ? 0.2 : 0.36;
          return [gemG, new THREE.Matrix4().makeTranslation(Math.cos(a) * (0.47 + l / 2), Math.sin(a) * (0.47 + l / 2), 0).multiply(new THREE.Matrix4().makeRotationZ(a - Math.PI / 2)).multiply(new THREE.Matrix4().makeScale(0.018, l, 0.008))];
        }))), GL, 0, 0, 0, 0, 0, 0, 1, 1, 1, rays);
        const corona = grp(sd);
        add(G("hcorona", () => merge(Array.from({ length: 28 }, (_, k) => {
          const a = (k / 28) * 6.2832;
          return [tooth, bas([Math.cos(a) * 0.47, Math.sin(a) * 0.47, 0], [Math.cos(a), Math.sin(a), 0], [0, 0, 1], 0.07, 0.022, 0.012)];
        }))), AU, 0, 0, 0, 0, 0, 0, 1, 1, 1, corona);
        add(sph, GL, 0, 0, 0, 0, 0, 0, 0.09, 0.09, 0.03, sd);
        halo(sd, 0, 0, 0, 1.8, 0.35);
        halo(sd, 0, 0, 0, 0.8, 0.6);
        // 尾の先の太陽の宝玉
        xt(tl.tip, CRY, [-0.12, 0, 0], [-1, 0, 0], 0.14, 0.03);
        halo(tl.tip, -0.12, 0, 0, 0.35, 0.6);
        // まわりをめぐる光の粒
        const motes = Array.from({ length: 10 }, (_, k) => {
          const g = grp(root);
          g.userData.nb = true;
          add(sph, GL, 0, 0, 0, 0, 0, 0, 0.014, 0.014, 0.014, g);
          halo(g, 0, 0, 0, 0.16, 0.7);
          return g;
        });
        anim.push(() => {
          const t = S.t;
          sr.rotation.y = -t * 0.5;
          rays.rotation.z = t * 0.15;
          corona.rotation.z = -t * 0.3;
          sd.position.y = 0.98 + Math.sin(t * 1.1) * 0.01;
          cont.forEach((o, k) => (o.rotation.x = t * (k % 2 ? -0.7 : 0.9)));
          motes.forEach((g, k) => {
            const a = t * (0.6 + (k % 3) * 0.15) + k * 0.628;
            g.position.set(Math.cos(a) * (0.55 + (k % 2) * 0.12), 0.55 + Math.sin(t * 1.3 + k) * 0.25, Math.sin(a) * (0.55 + (k % 2) * 0.12));
          });
        });
      },
      // ゼニス・ヴェロ・フェニックス(伝説 Lv12): 白熱の炎の不死鳥。羽の翼の上下に炎の翼を重ねた3組の翼・背中で回る炎の車輪の光輪・
      // 炎の冠と金の面・胸の鎧・長くたなびく炎の尾羽・舞い上がる火の粉
      zenithPhoenix() {
        const { hd, tg } = BUILD.bird();
        S.w = 4.6;
        const fc = dark ? glow.clone() : lin(0xff7a24);
        const FI = new THREE.MeshBasicMaterial(Object.assign({ color: fc.clone().multiplyScalar(0.95), map: tex("feather"), opacity: 0.9 }, ADD)); // 炎の羽
        const FI2 = new THREE.MeshBasicMaterial(Object.assign({ color: fc.clone().lerp(lin(0xfff0a0), 0.5).multiplyScalar(0.8), map: tex("feather"), opacity: 0.8 }, ADD));
        const AU = PM({ color: lin(dark ? 0x8a6ab0 : 0xf2c650), map: pt, bumpMap: pt, bumpScale: 0.003, metalness: 1, roughness: 0.16, clearcoat: 0.9, emissive: glow, emissiveIntensity: 0.12 });
        // 翼: 上の大きな炎の翼と、下の小さな炎の翼(羽の翼と合わせて3組)
        featherWing(root, 0.03, 0.68, 0.08, 1.08, { dih: 0.5, ph: -0.4, ft: FI, ft2: FI2 });
        featherWing(root, -0.05, 0.56, 0.08, 0.55, { dih: -0.15, ph: -1.0, amp: 0.7, ft: FI2, ft2: FI });
        // 頭: 金の面と、後ろへ燃え上がる炎の冠
        add(sw([[0.08, 0.075, 0], [0.13, 0.07, 0], [0.17, 0.055, 0]], [0.06, 0.05, 0.03], { nv: 16, ey: 0.45 }, "zmask"), AU, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
        const crown = grp(hd, 0.02, 0.1, 0);
        crown.userData.nb = true;
        add(G("zcrown", () => merge(Array.from({ length: 9 }, (_, k) => {
          const a = (k - 4) * 0.16, l = 0.36 - Math.abs(k - 4) * 0.04;
          return [tooth, bas([0, 0, Math.sin(a) * 0.04], [-1, 0.75 - Math.abs(a) * 0.4, Math.sin(a) * 0.8], [0, 1, 0], l, 0.035, 0.02)];
        }))), FI, 0, 0, 0, 0, 0, 0, 1, 1, 1, crown);
        halo(hd, 0.02, 0.1, 0, 0.45, 0.6);
        // 胸の鎧(3段)と肩の金の板
        for (let k = 0; k < 3; k++) add(hemi, k === 1 ? GE : AU, 0.2 - k * 0.07, 0.53 - k * 0.012, 0, 0, 0, -1.2 + k * 0.1, 0.1 - k * 0.012, 0.035, 0.12 - k * 0.012);
        mirror(root, (g) => {
          add(hemi, AU, 0.1, 0.62, 0.1, 0.9, 0, 0, 0.1, 0.05, 0.09, g);
          put(hornG(0.25, 0.5), AU, [0.08, 0.65, 0.14], [-0.6, 0.6, 0.5], [0, 1, 0], 0.14, 0.14, 0.14, g);
        });
        // 背中の炎の車輪: リム・スポーク・ハブが回り、外側に炎の歯
        const wh = grp(root, -0.14, 0.74, 0);
        wh.rotation.y = Math.PI / 2;
        wh.userData.nb = true;
        const spin = grp(wh);
        add(wheelG(28), AU, 0, 0, 0, 0, 0, 0, 0.42, 0.42, 0.42, spin);
        add(tor(0.04), GL, 0, 0, 0, 0, 0, 0, 0.43, 0.43, 0.43, spin);
        add(G("zflame", () => merge(Array.from({ length: 24 }, (_, k) => {
          const a = (k / 24) * 6.2832, l = k % 2 ? 0.1 : 0.17;
          return [tooth, bas([Math.cos(a) * 0.43, Math.sin(a) * 0.43, 0], [Math.cos(a + 0.5), Math.sin(a + 0.5), 0], [0, 0, 1], l, 0.03, 0.01)];
        }))), FI, 0, 0, 0, 0, 0, 0, 1, 1, 1, spin);
        add(annulus(0.7), RN, 0, 0, 0, Math.PI / 2, 0, 0, 0.3, 0.3, 0.3, wh);
        halo(wh, 0, 0, 0, 1.6, 0.35);
        // 炎の尾羽(長くたなびく5本)
        for (let k = 0; k < 5; k++) {
          const b = grp(tg, 0, 0, (k - 2) * 0.025);
          b.rotation.set((k - 2) * 0.12, (k - 2) * 0.14, -0.05);
          b.userData.nb = true;
          const st = chain(b, 0, 0, 10, 0.065, [0.022, 0.006], FI, { ey: 0.3, ez: 1.5, az: 0.12, ay: 0.12, w: 3, pz: 0.55, lag: 0.04, ph: k });
          add(featherG, FI2, 0.02, 0, 0, 0, Math.PI, 0, 0.3, 0.3, 0.45, st.tip);
        }
        // 舞い上がる火の粉
        const embers = Array.from({ length: 14 }, (_, k) => {
          const g = grp(root);
          g.userData.nb = true;
          glowC(g, 0, 0, 0, 0.07 + (k % 3) * 0.03, fc.clone().multiplyScalar(1.4), 0.85);
          return g;
        });
        anim.push(() => {
          const t = S.t;
          spin.rotation.z = -t * 1.2;
          wh.position.y = 0.74 + Math.sin(t * 1.2) * 0.012;
          crown.rotation.z = Math.sin(t * 4) * 0.05;
          embers.forEach((g, k) => {
            const f = (t * (0.25 + (k % 4) * 0.05) + k * 0.071) % 1, a = k * 2.4;
            g.position.set(-0.1 - f * 0.4 + Math.cos(a) * 0.15, 0.4 + f * 0.6, Math.sin(a) * (0.25 + f * 0.2));
            g.scale.setScalar(1 - f * 0.7);
          });
        });
      },
      golem() {
        S.w = 1.4;
        S.lift = 0.04;
        const rk = tex("rock", 2, 2), rkE = tex("rockE", 2, 2);
        const MR = PM({ color: base.clone().lerp(lin(0x9a948c), 0.6).multiplyScalar(1.2), map: rk, bumpMap: rk, bumpScale: 0.02, roughness: 0.85, metalness: 0.05, clearcoat: 0, emissive: glow, emissiveIntensity: 2.4, emissiveMap: rkE });
        const MX = PM({ color: glow, emissive: glow, emissiveIntensity: 0.7, roughness: 0.08, metalness: 0, clearcoat: 1, flatShading: true, transparent: true, opacity: 0.9 });
        // 胴・腰・頭(岩)。胸に核と金具
        add(boulder(1), MR, 0, 0.64, 0, 0, 0, 0, 0.25, 0.23, 0.24);
        add(boulder(2), MR, -0.03, 0.4, 0, 0, 0, 0, 0.15, 0.11, 0.15);
        const core = add(sph, GL, 0.2, 0.64, 0, 0, 0, 0, 0.06, 0.075, 0.075);
        add(tor(0.2), M2, 0.215, 0.64, 0, 0, Math.PI / 2, 0, 0.09, 0.09, 0.09);
        const rn = add(annulus(0.7), RN, 0.25, 0.64, 0, 0, 0, Math.PI / 2, 0.16, 0.16, 0.16);
        const hc = halo(root, 0.27, 0.64, 0, 0.5, 0.6);
        const hd = head(grp(root, 0.08, 0.93, 0));
        add(boulder(3), MR, 0, 0, 0, 0, 0, 0, 0.12, 0.1, 0.11, hd);
        add(boulder(4), MR, 0.04, -0.085, 0, 0, 0, 0, 0.085, 0.045, 0.08, hd); // あご
        add(sph, BK, 0.085, 0.0, 0, 0, 0, 0, 0.03, 0.03, 0.085, hd);
        add(sph, GL, 0.1, 0.0, 0, 0, 0, 0, 0.02, 0.016, 0.07, hd); // ひとつ目のすき間
        halo(hd, 0.13, 0, 0, 0.3, 0.6);
        for (let k = 0; k < 5; k++) xt(hd, MX, [-0.03 - Math.abs(k - 2) * 0.01, 0.08, (k - 2) * 0.04], [-0.3, 1, (k - 2) * 0.3], 0.2 - Math.abs(k - 2) * 0.04, 0.022); // 結晶の冠
        for (let k = 0; k < 6; k++) xt(root, MX, [-0.2, 0.6 + rnd(k) * 0.2, (rnd(k + 3) - 0.5) * 0.3], [-1, 0.6 + rnd(k + 5), (rnd(k + 3) - 0.5) * 1.2], 0.2 + rnd(k + 7) * 0.16, 0.03 + rnd(k + 9) * 0.02); // 背の結晶
        // 肩と、宙に浮く腕・こぶし
        const arms = [];
        mirror(root, (g, sg) => {
          add(boulder(5), MR, 0, 0.8, 0.3, 0, 0, 0, 0.14, 0.12, 0.14, g);
          xt(g, MX, [0, 0.88, 0.33], [-0.2, 1, 0.5], 0.2, 0.03);
          xt(g, MX, [-0.05, 0.86, 0.26], [-0.5, 1, 0.1], 0.14, 0.022);
          const a = grp(g, 0.03, 0.58, 0.4);
          add(boulder(6), MR, 0, 0, 0, 0, 0, 0, 0.085, 0.11, 0.085, a);
          const f = grp(a, 0.1, -0.2, 0.03);
          add(boulder(7), MR, 0, 0, 0, 0, 0, 0, 0.13, 0.15, 0.13, f);
          for (let k = 0; k < 4; k++) add(boulder(8), MR, 0.1, -0.1, (k - 1.5) * 0.06, 0, 0, 0, 0.05, 0.06, 0.035, f); // 指
          add(boulder(8), MR, 0.06, 0.0, -0.13, 0, 0, 0, 0.045, 0.055, 0.04, f);
          const wr = add(annulus(0.75), RN, 0, 0.1, 0, 0, 0, 0, 0.19, 0.19, 0.19, f);
          add(tor(0.07), M2, 0, 0.13, 0, Math.PI / 2, 0, 0, 0.1, 0.1, 0.1, f);
          arms.push([a, f, wr, sg]);
        });
        // 腰の下: 回りながら浮く岩のかけら
        const sh = [];
        for (let k = 0; k < 6; k++) sh.push(add(boulder(9 + (k % 3)), MR, 0, 0, 0, rnd(k) * 3, rnd(k + 1) * 3, 0, 0.05 + rnd(k + 2) * 0.03, 0.09 + rnd(k + 3) * 0.05, 0.05 + rnd(k + 4) * 0.03));
        const belt = add(annulus(0.8), RN, -0.03, 0.42, 0, 0, 0, 0, 0.28, 0.28, 0.28);
        anim.push(() => {
          const t = S.t;
          core.scale.setScalar(0.065 + Math.sin(t * 3) * 0.008);
          hc.scale.setScalar(0.5 + Math.sin(t * 3) * 0.08);
          rn.rotation.x = t * 0.9;
          belt.rotation.y = -t * 0.6;
          hd.rotation.y = Math.sin(t * 0.6) * 0.25 + S.turn * 0.3;
          hd.position.y = 0.93 + Math.sin(t * 1.4 + 1) * 0.012;
          for (const [a, f, wr, sg] of arms) {
            a.position.y = 0.58 + Math.sin(t * 1.4 + sg) * 0.025;
            a.rotation.z = Math.sin(t * 1.1 + sg * 1.5) * 0.18 - S.climb * 0.2;
            f.position.y = -0.2 + Math.sin(t * 1.4 + sg + 1) * 0.02;
            f.rotation.z = Math.sin(t * 1.3 + sg) * 0.2 + 0.2;
            wr.rotation.y = t * 1.5 * sg;
          }
          sh.forEach((o, k) => {
            const a = (k / 6) * 6.2832 + t * 0.7;
            o.position.set(Math.cos(a) * (0.1 + (k % 2) * 0.08) - 0.03, 0.2 - (k % 3) * 0.06 + Math.sin(t * 1.7 + k) * 0.025, Math.sin(a) * (0.1 + (k % 2) * 0.08));
            o.rotation.y = t * 0.5 + k;
          });
        });
        return { hd, arms, MR, MX, core };
      },
      machine() {
        S.w = 3.1;
        S.lift = 0.02;
        const GLS = PM({ color: glow.clone().multiplyScalar(0.5), emissive: glow, emissiveIntensity: 1.1, roughness: 0.02, metalness: 0, clearcoat: 1, clearcoatRoughness: 0 });
        // 機体: 胴・背の放熱ひれ・光る筋
        const HP = [[-0.34, 0.55, 0], [-0.18, 0.56, 0], [0.04, 0.56, 0], [0.24, 0.55, 0], [0.34, 0.54, 0]], HR = [0.05, 0.115, 0.14, 0.1, 0.065];
        add(sw(HP, HR, { nv: 28, ey: 0.85 }), M1, 0, 0, 0);
        add(sw(HP.map((p) => [p[0] * 0.8, p[1] + 0.012, 0]), HR.map((r) => r * 0.93), { nv: 24, ey: 0.85, ez: 0.8 }), GE, 0, 0, 0);
        add(G("mfins", () => merge([0, 1, 2, 3, 4, 5, 6].map((k) => [boxG, new THREE.Matrix4().makeScale(0.012, 0.05 - Math.abs(k - 2.5) * 0.006, 0.1).setPosition(-0.2 + k * 0.035, 0.675, 0)]))), M2, 0, 0, 0);
        mirror(root, (g) => add(sw(HP.map((p, i) => [p[0], p[1], HR[i] * 1.0]), [0.002, 0.01, 0.011, 0.01, 0.002], { nv: 8 }), GL, 0, 0, 0, 0, 0, 0, 1, 1, 1, g));
        // 機首の目(レンズ): 輪を重ねた中に光る玉
        const eyeG = grp(root, 0.36, 0.54, 0);
        for (let k = 0; k < 3; k++) add(tor(0.16), k === 1 ? GL : M2, k * 0.02, 0, 0, 0, Math.PI / 2, 0, 0.075 - k * 0.012, 0.075 - k * 0.012, 0.06, eyeG);
        add(sph, GLS, 0.03, 0, 0, 0, 0, 0, 0.05, 0.05, 0.05, eyeG);
        add(sph, BK, 0.07, 0, 0, 0, 0, 0, 0.014, 0.022, 0.022, eyeG);
        halo(eyeG, 0.09, 0, 0, 0.4, 0.6);
        anim.push(() => ((eyeG.rotation.y = Math.sin(S.t * 0.9) * 0.3 + S.turn * 0.3), (eyeG.rotation.z = Math.sin(S.t * 1.3) * 0.15)));
        // 胴をかこむ2重の輪(逆向きに回る)。歯のような突起つき
        const rings = [0.21, 0.26].map((r, i) => {
          const g = grp(root, -0.02, 0.56, 0);
          add(tor(0.07), i ? GE : M2, 0, 0, 0, 0, Math.PI / 2, 0, r, r, r, g);
          add(G("mteeth", () => merge(Array.from({ length: 16 }, (_, k) => [boxG, new THREE.Matrix4().makeRotationX((k / 16) * 6.2832).multiply(new THREE.Matrix4().makeTranslation(0, 1.08, 0)).multiply(new THREE.Matrix4().makeScale(0.2, 0.14, 0.16))]))), M2, 0, 0, 0, 0, 0, 0, r, r, r, g);
          g.userData.nb = true;
          return g;
        });
        anim.push(() => (rings[0].rotation.set(S.t * 1.7, 0, 0.25), rings[1].rotation.set(-S.t * 1.1, 0.5, -0.2)));
        // 左右の推進器: 吸気口の輪・噴射の炎・翼
        const pods = [];
        mirror(root, (g, sg) => {
          add(sw([[0, 0.58, 0.1], [-0.02, 0.6, 0.22], [-0.04, 0.58, 0.32]], [0.03, 0.022, 0.03], { nv: 10 }), M2, 0, 0, 0, 0, 0, 0, 1, 1, 1, g);
          const pd = grp(g, -0.05, 0.57, 0.36);
          add(sw([[-0.24, 0, 0], [-0.1, 0, 0], [0.06, 0, 0], [0.17, 0, 0]], [0.04, 0.075, 0.07, 0.045], { nv: 20 }), M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, pd);
          add(tor(0.14), M2, 0.17, 0, 0, 0, Math.PI / 2, 0, 0.05, 0.05, 0.05, pd);
          add(sph, BK, 0.165, 0, 0, 0, 0, 0, 0.02, 0.042, 0.042, pd);
          add(tor(0.1), GL, -0.02, 0, 0, 0, Math.PI / 2, 0, 0.076, 0.076, 0.076, pd);
          add(tor(0.18), M2, -0.24, 0, 0, 0, Math.PI / 2, 0, 0.044, 0.044, 0.044, pd);
          const fl = add(G("jetx", () => new THREE.ConeGeometry(1, 1, 16, 1, true).rotateZ(Math.PI / 2).translate(-0.5, 0, 0)), GL, -0.24, 0, 0, 0, 0, 0, 0.2, 0.036, 0.036, pd);
          fl.userData.nb = true;
          halo(pd, -0.28, 0, 0, 0.3, 0.6);
          // 翼(後退翼)と小さい前翼。ふちが光る
          const wg = grp(pd, -0.02, 0, 0.06);
          wg.userData.nb = true;
          add(ext("mwing", [[0.1, 0], [0.02, 0.42], [-0.12, 0.5], [-0.2, 0.46], [-0.13, 0.2], [-0.16, 0]], 0.012, 0.008), M1, 0, 0, 0, Math.PI / 2, 0, 0, 1, 1, 1, wg);
          add(ext("mwing2", [[0.06, 0.03], [0.0, 0.36], [-0.08, 0.4], [-0.06, 0.03]], 0.012, 0.004), GE, 0, 0.008, 0, Math.PI / 2, 0, 0, 1, 1, 1, wg);
          add(sw([[0.1, 0, 0], [0.02, 0, 0.42], [-0.12, 0, 0.5]], [0.008, 0.008, 0.008], { nv: 6 }), GL, 0, 0, 0, 0, 0, 0, 1, 1, 1, wg);
          add(ext("mcanard", [[0.06, 0], [0.0, 0.16], [-0.05, 0.16], [-0.04, 0]], 0.008, 0.005), M2, 0.18, 0.55, 0.1, Math.PI / 2 - 0.2, 0, 0, 1, 1, 1, g);
          pods.push([pd, fl, wg, sg]);
        });
        // 尾翼(V字)・アンテナ・腹の下のつかみ腕
        mirror(root, (g) => add(ext("mtail", [[0.06, 0], [-0.04, 0.2], [-0.12, 0.2], [-0.08, 0]], 0.008, 0.005), M2, -0.3, 0.6, 0.02, -0.5, 0, 0, 1, 1, 1, g));
        add(cylG, M2, -0.1, 0.76, 0, 0, 0, -0.3, 0.004, 0.2, 0.004);
        const bl = add(sph, GL, -0.07, 0.86, 0, 0, 0, 0, 0.012);
        const arms = [];
        mirror(root, (g, sg) => {
          const a = limb(g, [0.12, 0.45, 0.06], [[0, 0, 0], [0.06, -0.1, 0.02], [0.16, -0.12, 0.02]], [0.022, 0.018, 0.016], M2, { nv: 10 });
          add(sph, GL, 0.06, -0.1, 0.02, 0, 0, 0, 0.022, 0.022, 0.022, a);
          claws(a, [0.16, -0.12, 0.02], [1, -0.2, 0], [0, 1, 0], 0.08, 3, 0.7, M2);
          arms.push([a, sg]);
        });
        anim.push(() => {
          bl.visible = Math.sin(S.t * 6) > 0;
          for (const [pd, fl, wg, sg] of pods) {
            pd.rotation.z = Math.sin(S.t * 1.3 + sg) * 0.06 + S.climb * 0.3;
            fl.scale.x = 0.16 + Math.sin(S.t * 37 + sg) * 0.03 + Math.max(0, S.climb) * 0.14;
            wg.rotation.x = Math.sin(S.t * 2.1 + sg) * 0.08 - 0.12 - S.turn * sg * 0.15;
          }
          for (const [a, sg] of arms) a.rotation.z = Math.sin(S.t * 1.7 + sg) * 0.2 - 0.2;
        });
      },
      mage() {
        S.w = 1.8;
        S.lift = 0.04;
        const fig = grp(root);
        fig.rotation.z = -0.14;
        const C1 = CL();
        // 衣(すそがなびく)・胴・帯・肩かけ・高いえり
        robe(fig, C1, 0.64, 0.62, 0.095, 0.27, 0.16, 7);
        add(sw([[0, 0.6, 0], [0, 0.7, 0], [0, 0.82, 0]], [0.1, 0.11, 0.08], { nv: 20, ey: 0.85 }), M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, fig);
        add(tor(0.18), M2, 0, 0.63, 0, Math.PI / 2, 0, 0, 0.088, 0.1, 0.1, fig);
        add(gemG, GL, 0.1, 0.63, 0, 0, 0, 0, 0.022, 0.07, 0.022, fig);
        halo(fig, 0.12, 0.63, 0, 0.2, 0.5);
        add(sw([[0, 0.87, 0], [0, 0.82, 0], [0, 0.75, 0]], [0.06, 0.17, 0.21], { nv: 24, nu: 16 }), M2, 0, 0, 0, 0, 0, 0, 1, 1, 1, fig);
        add(tor(0.03), GL, 0, 0.752, 0, Math.PI / 2, 0, 0, 0.205, 0.205, 0.205, fig);
        add(G("mcollar", () => new THREE.CylinderGeometry(0.15, 0.08, 0.17, 24, 4, true, Math.PI * 0.75, Math.PI * 1.5)), PM({ color: M2.color, map: pt, metalness: 0.9, roughness: 0.3, side: THREE.DoubleSide }), 0, 0.92, 0, 0, 0, 0, 1, 1, 1, fig);
        // 頭巾(先がたれる)。中は暗く、目だけが光る
        const hd = head(grp(fig, 0.01, 0.94, 0));
        add(sph, M1, 0, 0, 0, 0, 0, 0, 0.088, 0.095, 0.085, hd);
        add(sw([[-0.02, 0.06, 0], [-0.1, 0.1, 0], [-0.19, 0.06, 0], [-0.22, -0.02, 0]], [0.065, 0.045, 0.022, 0.003], { nv: 14 }), M1, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
        add(sph, BK, 0.035, -0.008, 0, 0, 0, 0, 0.066, 0.07, 0.064, hd);
        add(tor(0.14), M2, 0.04, -0.005, 0, 0, Math.PI / 2, 0, 0.07, 0.076, 0.07, hd);
        mirror(hd, (g) => (add(sph, GL, 0.092, 0.0, 0.027, 0.3, 0, 0, 0.009, 0.009, 0.02, g), halo(g, 0.1, 0, 0.03, 0.05, 0.6)));
        const crown = [0, 1, 2, 3, 4].map((k) => add(gemG, GL, 0, 0, 0, 0, 0, 0, 0.01, 0.06, 0.01, hd));
        // そで(口が広い)と手
        const arm = (sg, rz, rx) => {
          const sh = grp(fig, 0, 0.8, sg * 0.14);
          sh.rotation.set(rx * sg, 0, rz);
          add(sw([[0, 0, 0], [0.08, -0.04, 0], [0.19, -0.04, 0]], [0.05, 0.058, 0.085], { nv: 18 }), C1, 0, 0, 0, 0, 0, 0, 1, 1, 1, sh);
          add(sph, BK, 0.18, -0.04, 0, 0, 0, 0, 0.015, 0.07, 0.07, sh);
          add(sph, M3, 0.22, -0.04, 0, 0, 0, 0, 0.03, 0.022, 0.026, sh);
          for (let k = 0; k < 4; k++) put(hornG(0.14, -0.5), M3, [0.235, -0.035, (k - 1.5) * 0.013], [1, 0.1, (k - 1.5) * 0.15], [0, 1, 0], 0.05, 0.05, 0.05, sh);
          return sh;
        };
        const ar = arm(1, 0.5, 0.3), al = arm(-1, 0.15, 0.5);
        // 杖: 三日月の先に光る玉
        const st = grp(ar, 0.24, -0.04, 0);
        st.rotation.z = -0.4;
        add(sw([[0, -0.5, 0], [0.01, -0.2, 0], [0, 0.1, 0], [0, 0.34, 0]], [0.008, 0.014, 0.013, 0.016], { nv: 10, rf: (u) => 1 + 0.25 * Math.max(0, Math.sin(u * 40)) ** 6 }, "staff"), M2, 0, 0, 0, 0, 0, 0, 1, 1, 1, st);
        add(tor(0.14, 4.4), M2, 0, 0.43, 0, 0, 0, 0, 0.09, 0.09, 0.09, st).rotation.z = -0.63;
        const orb = add(sph, GL, 0, 0.43, 0, 0, 0, 0, 0.045, 0.045, 0.045, st);
        const oh = halo(st, 0, 0.43, 0, 0.5, 0.6);
        const sat = [0, 1, 2].map(() => add(gemG, GL, 0, 0, 0, 0, 0, 0, 0.008, 0.045, 0.008, st));
        // 宙に浮く魔導書(表紙がゆっくり開閉する)
        const bk = grp(fig, 0.3, 0.62, -0.2);
        bk.userData.nb = true;
        const cov = [1, -1].map((s) => {
          const g = grp(bk);
          add(boxG, M2, 0, 0, s * 0.055, 0, 0, 0, 0.14, 0.012, 0.1, g);
          add(boxG, M3, 0, 0.012, s * 0.052, 0, 0, 0, 0.125, 0.014, 0.09, g);
          add(boxG, GL, 0, 0.0205, s * 0.052, 0, 0, 0, 0.08, 0.001, 0.05, g);
          return [g, s];
        });
        halo(bk, 0, 0.05, 0, 0.3, 0.4);
        // 足もとの魔法陣と、体をめぐる輪
        const circ = [[0.45, 0.02, 0.8], [0.3, 0.02, -1.3]].map(([r, y, sp]) => [add(annulus(0.82), RN, -0.05, y, 0, 0, 0, 0, r, r, r), sp]);
        const rg = [0, 1].map((k) => add(annulus(0.88), RN, 0, 0.5, 0, 0, 0, 0, 0.36 + k * 0.06, 0.36, 0.36 + k * 0.06));
        circ.concat(rg.map((r) => [r, 0])).forEach(([o]) => (o.userData.nb = true));
        anim.push(() => {
          const t = S.t;
          orb.scale.setScalar(0.045 + Math.sin(t * 4) * 0.007);
          oh.scale.setScalar(0.5 + Math.sin(t * 4) * 0.1);
          sat.forEach((o, k) => (o.position.set(Math.cos(t * 2.5 + k * 2.1) * 0.1, 0.43 + Math.sin(t * 1.7 + k) * 0.03, Math.sin(t * 2.5 + k * 2.1) * 0.1), (o.rotation.y = t * 3)));
          crown.forEach((o, k) => o.position.set(Math.cos(t * 1.2 + k * 1.2566) * 0.1 - 0.01, 0.15 + Math.sin(t * 2 + k) * 0.012, Math.sin(t * 1.2 + k * 1.2566) * 0.1));
          for (const [o, sp] of circ) o.rotation.y = t * sp;
          rg.forEach((o, k) => (o.rotation.set(0.5 * Math.sin(t * 0.7 + k * 2), t * (k ? -1.3 : 1), 0.45 * Math.cos(t * 0.6 + k)), (o.position.y = 0.5 + k * 0.15)));
          for (const [g, s] of cov) g.rotation.x = s * (-0.35 - Math.sin(t * 1.3) * 0.15);
          bk.position.y = 0.62 + Math.sin(t * 1.6) * 0.03;
          bk.rotation.y = 0.5 + Math.sin(t * 0.8) * 0.2;
          fig.rotation.z = -0.14 - S.climb * 0.1;
          hd.rotation.y = Math.sin(t * 0.7) * 0.2 + S.turn * 0.3;
          ar.rotation.z = 0.5 + Math.sin(t * 1.5) * 0.08;
          al.rotation.z = 0.15 + Math.sin(t * 1.6 + 1) * 0.1;
        });
      },
      spirit() {
        const dk = m.race === "悪魔" || (m.attr === "闇" && m.race !== "天使" && m.race !== "アンデット"), an = !dk && (m.race === "天使" || m.attr === "光");
        S.w = dk ? 5.6 : an ? 4.4 : 1.7;
        S.lift = dk || an ? 0.06 : 0.04;
        const fig = grp(root);
        fig.rotation.z = -0.2;
        const C1 = CL();
        // ぼろぼろの衣(先は細くなって後ろへ流れる)。あばら骨の中で核が光る
        robe(fig, C1, 0.66, 0.66, 0.1, 0.2, 0.32, 6, 0.78);
        add(sw([[0, 0.6, 0], [0, 0.72, 0], [0, 0.83, 0]], [0.07, 0.095, 0.075], { nv: 20, ey: 0.8 }), BK, 0, 0, 0, 0, 0, 0, 1, 1, 1, fig);
        for (let k = 0; k < 4; k++) add(tor(0.11, 5.0), an ? M2 : M3, 0, 0.8 - k * 0.045, 0, Math.PI / 2, 0, 0, 0.1 - k * 0.006, 0.125 - k * 0.008, 0.1, fig).rotation.z = 0.64 + Math.PI; // あばら
        const core = add(sph, GL, 0.02, 0.73, 0, 0, 0, 0, 0.04, 0.05, 0.04, fig);
        const hc = halo(fig, 0.06, 0.73, 0, 0.45, 0.6);
        add(sw([[0, 0.87, 0], [0, 0.83, 0], [0, 0.78, 0]], [0.05, 0.14, 0.17], { nv: 24, nu: 14 }), an ? M2 : C1, 0, 0, 0, 0, 0, 0, 1, 1, 1, fig); // 肩
        const hd = head(grp(fig, 0.02, 0.95, 0));
        // 細い腕と長い指
        const arms = [];
        mirror(fig, (g, sg) => {
          const sh = grp(g, 0, 0.82, 0.15);
          add(sw([[0, 0, 0], [0.04, -0.11, 0.02], [0.16, -0.14, 0.0]], [0.03, 0.024, 0.02], { nv: 12 }), an ? M1 : M3, 0, 0, 0, 0, 0, 0, 1, 1, 1, sh);
          add(sph, an ? M2 : M3, 0.04, -0.11, 0.02, 0, 0, 0, 0.03, 0.03, 0.03, sh);
          if (an) add(tor(0.25), M2, 0.12, -0.132, 0.005, 0, Math.PI / 2, 0, 0.026, 0.026, 0.026, sh).rotation.z = -0.2;
          for (let k = 0; k < 4; k++) put(hornG(0.1, -0.7), an ? M2 : M3, [0.16, -0.14, (k - 1.5) * 0.012], [1, -0.1, (k - 1.5) * 0.25], [0, 1, 0], dk ? 0.14 : 0.09, 0.09, 0.09, sh);
          arms.push([sh, sg]);
        });
        if (dk) {
          // 悪魔: 骨の面・巻いた角・膜の翼・先のとがった尾
          add(sph, M3, 0, 0, 0, 0, 0, 0, 0.078, 0.085, 0.072, hd);
          add(sw([[0.03, -0.04, 0], [0.08, -0.05, 0], [0.12, -0.06, 0]], [0.045, 0.04, 0.024], { nv: 14, ey: 0.8 }), M3, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
          add(G("dteeth", () => merge([-2, -1, 0, 1, 2].map((k) => [tooth, bas([0.115 - Math.abs(k) * 0.012, -0.075, k * 0.011], [0, -1, 0], [0, 0, 1], 0.022, 0.006, 0.006)]))), M3, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
          eye(hd, 0.06, 0.005, 0.034, 0.016);
          mirror(hd, (g) => {
            add(G("ramhorn", () => {
              const P = [];
              for (let i = 0; i <= 8; i++) {
                const a = (i / 8) * 4.4;
                P.push([-0.02 - Math.sin(a) * 0.09, 0.06 + (1 - Math.cos(a)) * 0.06, 0.05 + i * 0.016]);
              }
              return sweep(P, (u) => 0.034 * Math.pow(1 - u, 0.7) * (1 + 0.1 * Math.sin(u * 90)) + 0.002, { nv: 12, nu: 70 });
            }), M2, 0, 0, 0, 0, 0, 0, 1, 1, 1, g);
            add(sw([[0.02, 0.04, 0.03], [0.07, 0.05, 0.045], [0.1, 0.02, 0.035]], [0.008, 0.016, 0.004], { nv: 8 }), M3, 0, 0, 0, 0, 0, 0, 1, 1, 1, g);
          });
          add(gemG, GL, 0.075, 0.045, 0, 0, 0, -0.3, 0.01, 0.04, 0.01, hd);
          mirror(fig, (g) => put(hornG(0.2, 0.5), M3, [0, 0.86, 0.14], [-0.3, 0.7, 0.6], [0, 1, 0], 0.14, 0.14, 0.14, g));
          batWing(fig, -0.06, 0.8, 0.06, 0.82, { dih: 0.35 });
          const tl = chain(fig, -0.08, 0.5, 11, 0.06, [0.022, 0.008], M3, { bz: (k) => (k < 3 ? 0.5 : -0.25), az: 0.14, ay: 0.16, w: 3, pz: 0.6, lag: 0.05 });
          add(ext("dspade", [[0, 0.008], [-0.03, 0.05], [-0.12, 0], [-0.03, -0.05], [0, -0.008]], 0.004, 0.006), GL, 0, 0, 0, 0, 0, 0, 1, 1, 1, tl.tip);
        } else if (an) {
          // 天使: なめらかな面・光の輪・2組の羽の翼・光の槍・腰のリボン
          add(sph, M3, 0, 0, 0, 0, 0, 0, 0.076, 0.086, 0.07, hd);
          add(sw([[-0.05, 0.0, 0], [0.0, 0.085, 0], [0.07, 0.05, 0]], [0.06, 0.05, 0.02], { nv: 16, ez: 1.25, ey: 0.6 }), M2, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd); // かぶと
          add(tor(0.09, 2.2), GL, 0.008, 0.008, 0, Math.PI / 2, 0, 0, 0.072, 0.068, 0.07, hd).rotation.z = -1.1;
          halo(hd, 0.08, 0.01, 0, 0.2, 0.5);
          mirror(hd, (g) => add(G("awing", () => merge([0, 1, 2, 3].map((k) => [featherG, bas([0, 0, 0], [-1, 0.75 - k * 0.3, 0.25], [0, 0.3, 1], 0.2 - k * 0.025, 0.2, 0.2)]))), FT, -0.01, 0.03, 0.066, 0, 0, 0, 1, 1, 1, g));
          const hl = grp(hd, -0.07, 0.13, 0);
          hl.rotation.z = 0.35;
          hl.userData.nb = true;
          add(tor(0.05), GL, 0, 0, 0, Math.PI / 2, 0, 0, 0.12, 0.12, 0.12, hl);
          add(annulus(0.8), RN, 0, 0, 0, 0, 0, 0, 0.19, 0.19, 0.19, hl);
          for (let k = 0; k < 8; k++) xt(hl, GL, [Math.cos(k * 0.785) * 0.17, 0, Math.sin(k * 0.785) * 0.17], [Math.cos(k * 0.785), 0.001, Math.sin(k * 0.785)], k % 2 ? 0.06 : 0.1, 0.008, 0.004);
          anim.push(() => (hl.rotation.y = S.t * 0.6));
          featherWing(fig, -0.05, 0.82, 0.07, 0.95, { dih: 0.4 });
          featherWing(fig, -0.07, 0.72, 0.07, 0.6, { dih: -0.05, ph: -0.9, amp: 0.7 });
          const sp = grp(arms[0][0], 0.17, -0.14, 0);
          sp.rotation.z = 0.5;
          add(cylG, M2, 0.05, 0, 0, 0, 0, Math.PI / 2, 0.008, 0.8, 0.008, sp);
          add(ext("aspear", [[0, -0.012], [0.05, -0.04], [0.26, 0], [0.05, 0.04], [0, 0.012]], 0.002, 0.007), GL, 0.44, 0, 0, 0, 0, 0, 1, 1, 1, sp);
          add(tor(0.2), M2, 0.43, 0, 0, 0, Math.PI / 2, 0, 0.02, 0.02, 0.02, sp);
          halo(sp, 0.56, 0, 0, 0.4, 0.5);
          for (const sg of [1, -1]) {
            const rb = sheet(3, 14, (u, v, t, out) => {
              out[0] = -0.06 - v * 0.5;
              out[1] = 0.62 - v * 0.2 + Math.sin(t * 4 - v * 7 + sg) * 0.05 * v;
              out[2] = sg * (0.08 + v * 0.14) + (u - 0.5) * 0.05 + Math.sin(t * 3 - v * 5) * 0.04 * v;
            });
            add(rb.g, C1, 0, 0, 0, 0, 0, 0, 1, 1, 1, fig).userData.nb = true;
            anim.push(() => rb.upd(S.t));
          }
        } else {
          // 亡霊: 頭巾の中のどくろ・大鎌・まわりをめぐる人魂
          add(sph, C1, -0.01, 0.005, 0, 0, 0, 0, 0.092, 0.1, 0.09, hd);
          add(sw([[-0.03, 0.06, 0], [-0.11, 0.09, 0], [-0.2, 0.03, 0]], [0.065, 0.04, 0.003], { nv: 14 }), C1, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
          add(sph, BK, 0.03, -0.005, 0, 0, 0, 0, 0.07, 0.076, 0.068, hd);
          add(sph, M3, 0.035, 0.0, 0, 0, 0, 0, 0.058, 0.064, 0.052, hd);
          add(sw([[0.04, -0.045, 0], [0.07, -0.06, 0], [0.085, -0.075, 0]], [0.036, 0.032, 0.02], { nv: 12, ey: 0.8 }), M3, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
          add(G("gteeth", () => merge([-2, -1, 0, 1, 2].map((k) => [boxG, new THREE.Matrix4().makeScale(0.004, 0.016, 0.008).setPosition(0.098 - Math.abs(k) * 0.005, -0.072, k * 0.01)]))), BK, 0, 0, 0, 0, 0, 0, 1, 1, 1, hd);
          eye(hd, 0.078, 0.008, 0.024, 0.014, false);
          const sc = grp(arms[0][0], 0.17, -0.14, 0);
          sc.rotation.z = 1.3;
          sc.userData.nb = true;
          add(sw([[-0.4, 0, 0], [0, 0.012, 0], [0.42, 0, 0]], [0.01, 0.012, 0.01], { nv: 8 }), M2, 0, 0, 0, 0, 0, 0, 1, 1, 1, sc);
          const bl = grp(sc, 0.42, 0, 0);
          bl.rotation.z = 0.5;
          add(ext("scythe", [[0, 0], [0.05, 0.06], [0.02, 0.2], [-0.1, 0.36], [-0.26, 0.42], [-0.12, 0.3], [-0.04, 0.17], [-0.04, 0.02]], 0.002, 0.006, 40), M3, 0, 0, 0, 0, 0, 0, 1, 1, 1, bl);
          add(sw([[0.055, 0.06, 0], [0.03, 0.2, 0], [-0.09, 0.365, 0], [-0.26, 0.425, 0]], [0.004, 0.006, 0.006, 0.002], { nv: 6 }), GL, 0, 0, 0, 0, 0, 0, 1, 1, 1, bl);
        }
        // まわりをめぐる人魂
        const wisps = [0, 1, 2, 3].map((k) => {
          const g = grp(root);
          g.userData.nb = true;
          add(sph, GL, 0, 0, 0, 0, 0, 0, 0.022, 0.03, 0.022, g);
          add(tooth, GL, 0, 0.015, 0, 0, 0, Math.PI / 2, 0.06, 0.018, 0.018, g);
          halo(g, 0, 0, 0, 0.2, 0.6);
          return g;
        });
        anim.push(() => {
          const t = S.t;
          core.scale.set(0.04 + Math.sin(t * 3.4) * 0.006, 0.05 + Math.sin(t * 3.4) * 0.006, 0.04);
          hc.scale.setScalar(0.45 + Math.sin(t * 3.4) * 0.08);
          wisps.forEach((g, k) => g.position.set(Math.cos(t * 1.1 + k * 1.57) * 0.42, 0.55 + Math.sin(t * 1.9 + k * 2) * 0.22, Math.sin(t * 1.1 + k * 1.57) * 0.42));
          fig.rotation.z = -0.2 - S.climb * 0.12;
          hd.rotation.y = Math.sin(t * 0.7) * 0.2 + S.turn * 0.3;
          hd.rotation.z = Math.sin(t * 1.1) * 0.06 + 0.1;
          for (const [sh, sg] of arms) sh.rotation.set(0.25, 0, 0.45 + Math.sin(t * 1.4 + sg * 1.3) * 0.15);
        });
      },
      crystal() {
        S.w = 1.6;
        S.lift = 0.05;
        const MX = PM({ color: bright.clone().lerp(glow, 0.5), emissive: glow, emissiveIntensity: 0.3, roughness: 0.05, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.02, flatShading: true, transparent: true, opacity: 0.86, envMapIntensity: 1.6 });
        // 大きな結晶と、まわりに生えた小さな結晶。中に光る芯
        const cg = grp(root, 0, 0.6, 0);
        const core = add(sph, GL, 0, 0, 0, 0, 0, 0, 0.05, 0.2, 0.05, cg);
        add(gemG, MX, 0, 0, 0, 0, 0.3, 0, 0.15, 0.72, 0.15, cg);
        for (let k = 0; k < 11; k++) {
          const a = (k / 11) * 6.2832 + rnd(k), up = k % 2 ? 1 : -1, l = 0.2 + rnd(k + 20) * 0.18;
          put(gemG, MX, [Math.cos(a) * 0.09, up * (0.1 + rnd(k + 4) * 0.08), Math.sin(a) * 0.09], [Math.sin(a), 0, -Math.cos(a)], [Math.cos(a) * 0.55, up, Math.sin(a) * 0.55], 0.04 + rnd(k + 8) * 0.025, l, 0.04 + rnd(k + 8) * 0.025, cg);
        }
        const hc = halo(cg, 0, 0, 0, 0.9, 0.5);
        // 結晶をつかむ金のつめと、逆向きに回る2本の輪
        for (const up of [1, -1]) for (let k = 0; k < 3; k++) {
          const a = k * 2.094 + (up > 0 ? 0 : 1.05);
          put(hornG(0.14, 1.1, 0.06), M2, [Math.cos(a) * 0.2, up * 0.28, Math.sin(a) * 0.2], [-Math.cos(a) * 0.2, -up, -Math.sin(a) * 0.2], [-Math.cos(a), 0, -Math.sin(a)], 0.22, 0.22, 0.22, cg);
        }
        for (const up of [1, -1]) add(tor(0.12), M2, 0, up * 0.27, 0, Math.PI / 2, 0, 0, 0.2, 0.2, 0.2, cg);
        const rings = [0, 1].map((i) => {
          const g = grp(cg);
          g.userData.nb = true;
          add(tor(0.035), M2, 0, 0, 0, Math.PI / 2, 0, 0, 0.36 + i * 0.06, 0.36 + i * 0.06, 0.36, g);
          add(annulus(0.86), RN, 0, 0, 0, 0, 0, 0, 0.35 + i * 0.06, 0.35, 0.35 + i * 0.06, g);
          for (let k = 0; k < 6; k++) add(gemG, GL, Math.cos(k * 1.047) * (0.36 + i * 0.06), 0, Math.sin(k * 1.047) * (0.36 + i * 0.06), 0, 0, 0, 0.012, 0.06, 0.012, g);
          return g;
        });
        // 左右に浮く刃のような結晶(腕のかわり)
        const blades = [];
        mirror(root, (g, sg) => {
          const b = grp(g, 0.05, 0.62, 0.42);
          b.userData.nb = true;
          add(gemG, MX, 0, 0, 0, 0, 0, -0.5, 0.045, 0.42, 0.03, b);
          add(sph, GL, 0, 0, 0, 0, 0, -0.5, 0.012, 0.14, 0.01, b);
          add(tor(0.15), M2, 0, 0, 0, Math.PI / 2, 0, 0, 0.05, 0.05, 0.05, b);
          blades.push([b, sg]);
        });
        // めぐるかけらと、ときどき走る稲妻
        const sh = [0, 1, 2, 3, 4, 5, 6].map((k) => add(gemG, k % 2 ? GL : MX, 0, 0, 0, 0, 0, 0, 0.02 + rnd(k + 9) * 0.015, 0.09 + rnd(k) * 0.06, 0.02 + rnd(k + 9) * 0.015));
        sh.forEach((o) => (o.userData.nb = true));
        const bolts = [0, 1, 2].map((k) => {
          const P = [[0, 0, 0]];
          for (let i = 1; i <= 7; i++) P.push([i * 0.075, (hash(k * 50 + i) - 0.5) * 0.12, (hash(k * 50 + i + 20) - 0.5) * 0.12]);
          const g = grp(cg);
          g.userData.nb = true;
          add(G("bolt" + k, () => {
            const parts = [];
            for (let i = 0; i < 7; i++) {
              const d = [P[i + 1][0] - P[i][0], P[i + 1][1] - P[i][1], P[i + 1][2] - P[i][2]];
              parts.push([cylG, bas(P[i], [-d[1], d[0], 0.0001], d, 0.006, Math.hypot(d[0], d[1], d[2]), 0.006).multiply(new THREE.Matrix4().makeTranslation(0, 0.5, 0))]);
            }
            return merge(parts);
          }), GL, 0, 0, 0, 0, 0, 0, 1, 1, 1, g);
          return g;
        });
        anim.push(() => {
          const t = S.t;
          cg.rotation.y = t * 0.5;
          core.scale.set(0.05 + Math.sin(t * 5) * 0.012, 0.2, 0.05 + Math.sin(t * 5) * 0.012);
          hc.scale.setScalar(0.9 + Math.sin(t * 5) * 0.15);
          rings[0].rotation.set(0.5 + Math.sin(t * 0.7) * 0.2, t * 1.3, 0.2);
          rings[1].rotation.set(-0.4, -t * 0.9, 0.5 + Math.cos(t * 0.6) * 0.2);
          for (const [b, sg] of blades) ((b.position.y = 0.62 + Math.sin(t * 1.6 + sg) * 0.05), (b.rotation.z = Math.sin(t * 1.2 + sg) * 0.2 - S.climb * 0.3), (b.rotation.y = Math.sin(t * 0.9) * 0.3));
          sh.forEach((o, k) => {
            const a = (k / 7) * 6.2832 + t * (0.9 + (k % 3) * 0.2);
            o.position.set(Math.cos(a) * 0.5, 0.6 + Math.sin(t * 2 + k * 1.3) * 0.28, Math.sin(a) * 0.5);
            o.rotation.set(t + k, t * 2, 0.4);
          });
          bolts.forEach((g, k) => {
            const n = Math.floor(t * 11 + k * 3.7), on = hash(n * 7 + k) > 0.55;
            g.visible = on;
            if (on) g.rotation.set(hash(n) * 6.28, hash(n + 5) * 6.28, hash(n + 9) * 6.28);
          });
        });
      },
    };
    BUILD[sp || kind]();
    // 高さ1ほどにそろえて、足もとを原点へ(翼・マントなど、はみ出してよい部品は測らない)
    const wrap = new THREE.Group();
    wrap.add(root);
    const tick = (t) => {
      const dt = Math.min(0.1, Math.max(0, t - S.t)), d = wrap.userData.drive;
      S.t = t;
      // 頭の向き: 相手がいればそちらを見る(update が角度を渡す)。いなければ、ゆっくり辺りを見回す
      let ly = Math.sin(t * 0.31 + (hsh % 9)) * Math.sin(t * 0.17 + 1) * 0.3, lp = Math.sin(t * 0.23 + 2) * 0.08, atk = 0;
      if (d) {
        const k = Math.min(1, dt * 5);
        S.climb += (d.climb - S.climb) * k;
        S.turn += (d.turn - S.turn) * k;
        if (d.lookY != null) ((ly = d.lookY), (lp = d.lookP || 0));
        atk = d.atk || 0;
      }
      const kl = Math.min(1, dt * 3.5);
      S.lookY += (ly - S.lookY) * kl;
      S.lookP += (lp - S.lookP) * kl;
      S.atk += (atk - S.atk) * Math.min(1, dt * 12);
      // 攻撃の構えでは、翼を大きく速く打つ
      S.amp = 0.75 + 0.35 * S.climb + 0.5 * S.atk;
      S.fold = Math.max(0, -S.climb) * (1 - S.atk);
      S.ph += dt * S.w * (1 + 0.3 * S.climb + 0.8 * S.atk);
      for (const f of anim) f(t);
      for (const h of S.heads) ((h.rotation.y += S.lookY * 0.7), (h.rotation.z += S.lookP * 0.6 + S.atk * 0.15));
      // 息づかい(胸がゆっくりふくらむ)と、光る線の明滅
      const br = Math.sin(t * 1.7 + (hsh % 7));
      root.scale.set(S.k, S.k * (1 + 0.012 * br), S.k * (1 + 0.02 * br));
      U.uPulse.value = 1 + (0.2 + 0.06 * tier) * Math.sin(t * 2.6 + (hsh % 5)) + S.atk * 1.4;
      wrap.userData.lift = -Math.sin(S.ph - 0.5) * S.lift * S.amp; // 打ち下ろすと体が持ち上がる
    };
    tick(0);
    root.updateMatrixWorld(true);
    const bx = new THREE.Box3(), tb = new THREE.Box3();
    const measure = (o) => {
      if (o.userData.nb) return;
      if (o.isMesh) {
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        bx.union(tb.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld));
      }
      for (const c of o.children) measure(c);
    };
    measure(root);
    const sz = bx.getSize(new THREE.Vector3());
    const k = 1 / Math.max(sz.y, sz.x * 0.62, 0.6);
    S.k = k;
    root.scale.setScalar(k);
    root.position.set((-(bx.min.x + bx.max.x) / 2) * k * 0.5, -bx.min.y * k, 0);
    // 格の高いモンスター(専用の姿を持たないもの)は、体のまわりに光の輪とめぐるかけらをまとう
    if (!sp && tier >= 2) {
      const R = Math.max(sz.y, sz.x * 0.62) * 0.55, og = grp(root, (bx.min.x + bx.max.x) / 2, (bx.min.y + bx.max.y) / 2, 0);
      og.userData.nb = true;
      const r1 = grp(og), r2 = tier >= 3 ? grp(og) : null, n = tier >= 3 ? 6 : 3;
      add(tor(0.008), GL, 0, 0, 0, Math.PI / 2, 0, 0, R, R, R, r1);
      const gems = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 6.2832, g = add(gemG, i % 2 ? M2 : GL, Math.cos(a) * R, 0, Math.sin(a) * R, 0, 0, 0.3, 0.022, 0.1, 0.022, r1);
        gems.push(g);
        halo(r1, Math.cos(a) * R, 0, Math.sin(a) * R, 0.16, 0.5);
      }
      if (r2) {
        add(tor(0.006), GL, 0, 0, 0, Math.PI / 2, 0, 0, R * 1.18, R * 1.18, R * 1.18, r2);
        add(annulus(0.9), RN, 0, 0, 0, 0, 0, 0, R * 1.18, R * 1.18, R * 1.18, r2);
      }
      anim.push(() => {
        const t = S.t;
        r1.rotation.set(0.42 + Math.sin(t * 0.5) * 0.12, t * 0.7, 0.18);
        if (r2) r2.rotation.set(-0.55, -t * 0.4, 0.75 + Math.cos(t * 0.4) * 0.1);
        for (const g of gems) g.rotation.y = t * 2.2;
      });
    }
    // どの材質にも、ふちの光・現れ方・打たれた光を足す
    const envM = [];
    root.traverse((o) => {
      if (o.material)
        for (const x of Array.isArray(o.material) ? o.material : [o.material]) {
          fx(x, U);
          if (x.envMapIntensity != null && !envM.includes(x)) ((x.userData.env0 = x.envMapIntensity), envM.push(x));
        }
    });
    // 夜は空の映り込みを弱める(昼の空が映ったままだと、夜の街で白っぽく浮く)
    wrap.userData.night = (n) => {
      for (const x of envM) x.envMapIntensity = x.userData.env0 * (1 - 0.6 * n);
    };
    // 見せ場の絵を撮るときの、全体の大きさ(下でまとめると、形からは測れなくなる)
    wrap.updateMatrixWorld(true);
    wrap.userData.bbox = new THREE.Box3().setFromObject(wrap);
    // ---- 部品を、材質ごとに1つの形へまとめる(描く回数を1体で十数回に減らす。見た目は同じ) ----
    // 時刻と飛び方をいろいろに変えて動かしてみて、位置・向き・大きさが一度も変わらなかった部品を「動かない」とする。
    // 動く部品は骨にして、まとめた形の頂点を骨につなぐ(部品はそれぞれ今までどおり動く)。
    // 点いたり消えたりする部品(稲妻など)は、その下だけ今までどおり別々に描く
    {
      const nodes = [];
      root.traverse((o) => nodes.push(o));
      const bkey = JSON.stringify([sp || kind, m.name, side, m.race, m.icon, mattr, !!m.ace, !!m.synchro, !!m.legend, tier]);
      let dyn = BAKE.get(bkey);
      if (!dyn || dyn.length !== nodes.length) {
        const keep = Object.assign({}, S);
        const rec = () => {
          const a = new Float64Array(nodes.length * 11);
          nodes.forEach((o, i) => a.set([o.position.x, o.position.y, o.position.z, o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w, o.scale.x, o.scale.y, o.scale.z, o.visible ? 1 : 0], i * 11));
          return a;
        };
        const a0 = rec();
        dyn = new Uint8Array(nodes.length); // 1=動く 2=点いたり消えたりする
        for (let i = 1; i <= 48; i++) {
          wrap.userData.drive = { climb: Math.sin(i * 1.3), turn: Math.cos(i * 2.1), lookY: Math.sin(i * 0.7) * 0.5, lookP: Math.cos(i * 0.9) * 0.3, atk: i % 4 === 0 ? 1 : 0 };
          tick(S.t + 0.04 + hash(i * 13 + 5) * 0.9);
          const a = rec();
          for (let j = 0; j < a.length; j++) if (Math.abs(a[j] - a0[j]) > 1e-9) dyn[(j / 11) | 0] |= j % 11 === 10 ? 2 : 1;
        }
        Object.assign(S, keep);
        wrap.userData.drive = undefined;
        tick(0);
        BAKE.set(bkey, dyn);
      }
      root.updateMatrixWorld(true);
      const idx = new Map(nodes.map((o, i) => [o, i])), groups = new Map(), I4 = new THREE.Matrix4(), mats = [], bones = [];
      const ok = (c) => c.isMesh && !c.isSkinnedMesh && STATIC.has(c.geometry) && !Array.isArray(c.material) && c.geometry.attributes.normal;
      const push = (c, anchor, M, plain) => {
        let mi = mats.indexOf(c.material);
        if (mi < 0) mi = mats.push(c.material) - 1;
        const gk = (plain ? idx.get(anchor) : "s") + "/" + mi + "/" + (c.castShadow ? 1 : 0) + "/" + c.renderOrder;
        let g = groups.get(gk);
        if (!g) groups.set(gk, (g = { anchor, plain, mat: c.material, cast: c.castShadow, ro: c.renderOrder, parts: [], src: [] }));
        let bi = 0;
        if (!plain && (bi = bones.indexOf(anchor)) < 0) bi = bones.push(anchor) - 1;
        g.parts.push(plain ? [c.geometry, M] : [c.geometry, M, bi, anchor.matrixWorld.determinant() < 0]);
        g.src.push(c);
      };
      const walk = (o, anchor, M, plain) => {
        for (const c of o.children) {
          const d = dyn[idx.get(c)];
          if (d == null) continue;
          if (!c.visible && !(d & 2)) continue; // ずっと見えない部品はそのまま
          if (d) {
            const pl = plain || !!(d & 2);
            if (!pl && ok(c)) push(c, c, I4, false);
            walk(c, c, I4, pl);
            continue;
          }
          c.updateMatrix();
          const Mc = M.clone().multiply(c.matrix);
          if (ok(c) && (!plain || !c.children.length)) push(c, anchor, Mc, plain);
          walk(c, anchor, Mc, plain);
        }
      };
      walk(root, root, I4, false);
      const skel = bones.length ? new THREE.Skeleton(bones, bones.map(() => new THREE.Matrix4())) : null;
      for (const [gk, g] of groups) {
        if (g.plain && g.parts.length < 2) continue;
        const ck = bkey + "#" + gk;
        let geo = BGEO.get(ck);
        if (!geo) (BGEO.set(ck, (geo = merge(g.parts))), STATIC.add(geo));
        // まとめた元の部品は描かない(骨や、子の親として残すものは、層を外して見えなくする)
        for (const c of g.src) c.children.length || bones.includes(c) ? (c.layers.mask = 0) : c.parent.remove(c);
        let o;
        if (g.plain) o = new THREE.Mesh(geo, g.mat);
        else {
          o = new THREE.SkinnedMesh(geo, g.mat);
          o.bind(skel, I4);
          // 画面の外かどうかは、体全体をおおう球で調べる(形の頂点は骨ごとの座標なので、形からは測れない)
          if (!geo.boundingSphere || !geo.userData.bs) {
            const bb = wrap.userData.bbox, c = bb.getCenter(new THREE.Vector3()).sub(root.position).divideScalar(S.k);
            geo.boundingSphere = new THREE.Sphere(c, (bb.getSize(new THREE.Vector3()).length() / S.k) * 0.85);
            geo.userData.bs = 1;
          }
        }
        o.castShadow = g.cast;
        o.renderOrder = g.ro;
        o.userData.nb = true;
        (g.plain ? g.anchor : root).add(o);
      }
    }
    wrap.userData.tick = tick;
    wrap.userData.kind = kind;
    wrap.userData.U = U;
    wrap.userData.tier = tier;
    wrap.userData.glow = glow;
    // 属性(まわりに舞う粒の種類を決める)。属性のないカードは、体の色から決める
    wrap.userData.elem = kind === "crystal" || sp === "voltRhino" ? "雷" : mattr || (side === "opp" ? "闇" : ["風", "水", "炎", "光"][hsh % 4]);
    return wrap;
  }

  return { proc, tex, glowTex, geoOf, G, TEXC, STATIC };
})();

if (typeof module !== "undefined") module.exports = MonBuild;
