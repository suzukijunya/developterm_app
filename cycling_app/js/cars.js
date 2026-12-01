// 実在の車種(js/cars.js)。街を走る車の形を作る。city.js の Traffic が使う。
// ・車体は、実際の寸法(全長・全幅・全高・ホイールベース・トレッド・タイヤの大きさ)から決めた
//   「横から見た線」「上から見た線」をもとに、前から後ろへ並べた断面をつないで作る(箱ではない)。
//   屋根やガラスは内側へ傾き、タイヤの所は車体をくりぬく。
// ・顔つき(ライト・グリル)・後ろ姿(テールランプ)・ドアの線などは、車体の面にぴったりそわせた「貼り絵」(色の面)で描く。
// ・メーカーのエンブレム・車名の文字・ナンバープレート・ホイールの柄は、キャンバスに自前で描いた1枚の絵から貼る
//   (公式の画像や、よその3Dモデルは使わない)。
// ・1台は 細部・車体(塗装)・ナンバー・ガラス の4つ(トラックはナンバーを細部に入れて3つ)。夜は「ライトの光」が1つ、
//   ブレーキ中は「ブレーキランプ」が1つ加わる(ライトの光は、city.js が路面を照らす光と1つにまとめる)。
//   形は車種ごとに1回だけ作り、色ちがいは色の表だけを差しかえる。材質は全部の車で共通。
const Cars = (() => {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const ss = (a, b, x) => {
    const t = clamp((x - a) / (b - a || 1e-9), 0, 1);
    return t * t * (3 - 2 * t);
  };
  // a〜b の間は 1、その外へ w かけて 0 になる
  const bump = (x, a, b, w) => ss(a - w, a, x) * (1 - ss(b, b + w, x));
  // 画面用の色(0xrrggbb)を、光の計算用の値にする。k は明るさの倍率(1より大きいと、まぶしい光)
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const rgb = (hex, k = 1) => [lin(((hex >> 16) & 255) / 255) * k, lin(((hex >> 8) & 255) / 255) * k, lin((hex & 255) / 255) * k];
  // 点の列 [[x, y], …] を通る、なめらかで行きすぎない曲線(x → y)。数だけ渡すと、いつもその値
  function curve(pts) {
    if (typeof pts === "number") return () => pts;
    const n = pts.length, X = pts.map((p) => p[0]), Y = pts.map((p) => p[1]), M = new Array(n).fill(0), h = [], d = [];
    for (let i = 0; i < n - 1; i++) (h[i] = X[i + 1] - X[i] || 1e-9), (d[i] = (Y[i + 1] - Y[i]) / h[i]);
    M[0] = d[0];
    M[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) {
      if (d[i - 1] * d[i] <= 0) continue;
      const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1];
      M[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
    return (x) => {
      if (x <= X[0]) return Y[0];
      if (x >= X[n - 1]) return Y[n - 1];
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        if (X[m] <= x) lo = m;
        else hi = m;
      }
      const t = (x - X[lo]) / h[lo], t2 = t * t, t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * Y[lo] + (t3 - 2 * t2 + t) * h[lo] * M[lo] + (-2 * t3 + 3 * t2) * Y[lo + 1] + (t3 - t2) * h[lo] * M[lo + 1];
    };
  }

  // ---------- 絵(アトラス): エンブレム・車名・ナンバー・ホイールの柄を、1枚のキャンバスに描く ----------
  const SANS = "'Helvetica Neue','Arial','Hiragino Sans','Noto Sans JP',sans-serif";
  const JP = "'Hiragino Sans','Hiragino Kaku Gothic ProN','Noto Sans JP','Yu Gothic','Meiryo',sans-serif";
  function makeAtlas(scale) {
    const W = 2048, H = 1024, cv = document.createElement("canvas");
    cv.width = W * scale;
    cv.height = H * scale;
    const c = cv.getContext("2d");
    c.scale(scale, scale);
    c.fillStyle = "#fff";
    c.fillRect(0, 0, 20, 20); // 絵を貼らない面は、この白い所を見る
    let x = 28, y = 0, rowH = 24;
    // w×h の場所を取って描く。返すのは、貼るときの位置 [u0, v0(下), u1, v1(上)]
    function cell(w, h, draw) {
      const pad = 6;
      if (x + w + pad > W) (x = 0), (y += rowH + pad), (rowH = 0);
      const cx = x, cy = y;
      x += w + pad;
      rowH = Math.max(rowH, h);
      if (cy + h > H) return [10 / W, 1 - 10 / H, 10 / W, 1 - 10 / H]; // あふれたら白(絵なし)
      c.save();
      c.translate(cx, cy);
      c.beginPath();
      c.rect(0, 0, w, h);
      c.clip();
      draw(c, w, h);
      c.restore();
      return [(cx + 0.5) / W, 1 - (cy + h - 0.5) / H, (cx + w - 0.5) / W, 1 - (cy + 0.5) / H];
    }
    return { cv, cell, white: [10 / W, 1 - 10 / H], used: () => y + rowH };
  }
  // 文字(幅に入る大きさで)
  function label(c, text, x, y, size, o = {}) {
    c.font = `${o.it ? "italic " : ""}${o.w || 800} ${size}px ${o.jp ? JP : SANS}`;
    c.textAlign = o.align || "center";
    c.textBaseline = "middle";
    if (o.stroke) (c.lineWidth = o.sw || size * 0.12), (c.strokeStyle = o.stroke), (c.lineJoin = "round"), c.strokeText(text, x, y, o.max);
    c.fillStyle = o.fill || "#fff";
    c.fillText(text, x, y, o.max);
  }
  const CHROME = "#e3e7ea", CHROME_D = "#6d747a";
  // メーカーのエンブレム(自前の絵。金属の線で描く)。どれも w×h いっぱいに描く
  const EMBLEM = {
    // 3つのだ円
    toyota(c, w, h) {
      const el = (rx, ry, cy, lw) => {
        for (const [col, d] of [[CHROME_D, 2.2], [CHROME, 0]]) {
          c.strokeStyle = col;
          c.lineWidth = lw + d;
          c.beginPath();
          c.ellipse(w / 2, cy, rx, ry, 0, 0, Math.PI * 2);
          c.stroke();
        }
      };
      el(w * 0.44, h * 0.42, h * 0.5, h * 0.085);
      el(w * 0.14, h * 0.34, h * 0.42, h * 0.07);
      el(w * 0.3, h * 0.14, h * 0.27, h * 0.065);
    },
    // 角を丸めた枠に H
    honda(c, w, h) {
      const fr = (lw, col) => {
        c.strokeStyle = col;
        c.lineWidth = lw;
        c.beginPath();
        c.moveTo(w * 0.2, h * 0.1);
        c.lineTo(w * 0.8, h * 0.1);
        c.quadraticCurveTo(w * 0.93, h * 0.1, w * 0.91, h * 0.25);
        c.lineTo(w * 0.83, h * 0.8);
        c.quadraticCurveTo(w * 0.81, h * 0.9, w * 0.7, h * 0.9);
        c.lineTo(w * 0.3, h * 0.9);
        c.quadraticCurveTo(w * 0.19, h * 0.9, w * 0.17, h * 0.8);
        c.lineTo(w * 0.09, h * 0.25);
        c.quadraticCurveTo(w * 0.07, h * 0.1, w * 0.2, h * 0.1);
        c.closePath();
        c.stroke();
      };
      fr(h * 0.1, CHROME_D);
      fr(h * 0.065, CHROME);
      for (const [col, d] of [[CHROME_D, h * 0.02], [CHROME, 0]]) {
        c.fillStyle = col;
        c.beginPath();
        c.moveTo(w * 0.27 - d, h * 0.22 - d);
        c.lineTo(w * 0.41 + d, h * 0.22 - d);
        c.lineTo(w * 0.42 + d, h * 0.43);
        c.lineTo(w * 0.58 - d, h * 0.43);
        c.lineTo(w * 0.59 - d, h * 0.22 - d);
        c.lineTo(w * 0.73 + d, h * 0.22 - d);
        c.lineTo(w * 0.68 + d, h * 0.79 + d);
        c.lineTo(w * 0.56 - d, h * 0.79 + d);
        c.lineTo(w * 0.57 - d, h * 0.58);
        c.lineTo(w * 0.43 + d, h * 0.58);
        c.lineTo(w * 0.44 + d, h * 0.79 + d);
        c.lineTo(w * 0.32 - d, h * 0.79 + d);
        c.closePath();
        c.fill();
      }
    },
    // GT-R(GT は銀、R は赤)
    gtr(c, w, h) {
      c.fillStyle = "#15171a";
      c.fillRect(0, h * 0.12, w, h * 0.76);
      label(c, "GT", w * 0.34, h * 0.52, h * 0.6, { it: true, w: 900, fill: CHROME, stroke: "#5c6268", sw: 2 });
      c.fillStyle = CHROME;
      c.fillRect(w * 0.56, h * 0.46, w * 0.08, h * 0.09);
      label(c, "R", w * 0.8, h * 0.52, h * 0.66, { it: true, w: 900, fill: "#d81e2a", stroke: "#f2f2f2", sw: 2 });
    },
    // 盾の形(金の地に、赤と黒のしま。真ん中に小さな盾)
    porsche(c, w, h) {
      const sh = (k) => {
        c.beginPath();
        c.moveTo(w * (0.5 - 0.42 * k), h * (0.5 - 0.44 * k));
        c.lineTo(w * (0.5 + 0.42 * k), h * (0.5 - 0.44 * k));
        c.lineTo(w * (0.5 + 0.42 * k), h * (0.5 + 0.1 * k));
        c.quadraticCurveTo(w * (0.5 + 0.4 * k), h * (0.5 + 0.38 * k), w * 0.5, h * (0.5 + 0.47 * k));
        c.quadraticCurveTo(w * (0.5 - 0.4 * k), h * (0.5 + 0.38 * k), w * (0.5 - 0.42 * k), h * (0.5 + 0.1 * k));
        c.closePath();
      };
      sh(1);
      c.fillStyle = "#7a5a14";
      c.fill();
      c.save();
      sh(0.92);
      c.clip();
      c.fillStyle = "#d9ae3c";
      c.fillRect(0, 0, w, h);
      // 左上・右下は赤と黒のしま
      for (const [x0, y0] of [[0.08, 0.2], [0.5, 0.52]])
        for (let k = 0; k < 4; k++) ((c.fillStyle = k % 2 ? "#17181a" : "#c8201e"), c.fillRect(w * x0, h * (y0 + k * 0.08), w * 0.42, h * 0.08));
      c.fillStyle = "#17181a";
      c.fillRect(0, h * 0.06, w, h * 0.12);
      label(c, "PORSCHE", w / 2, h * 0.125, h * 0.09, { fill: "#d9ae3c", w: 900 });
      c.restore();
      c.beginPath();
      c.moveTo(w * 0.36, h * 0.34);
      c.lineTo(w * 0.64, h * 0.34);
      c.lineTo(w * 0.64, h * 0.55);
      c.quadraticCurveTo(w * 0.6, h * 0.7, w * 0.5, h * 0.72);
      c.quadraticCurveTo(w * 0.4, h * 0.7, w * 0.36, h * 0.55);
      c.closePath();
      c.fillStyle = "#e9c14e";
      c.fill();
      c.lineWidth = 1.5;
      c.strokeStyle = "#7a5a14";
      c.stroke();
      c.fillStyle = "#17181a"; // 真ん中の馬(小さな影)
      c.beginPath();
      c.ellipse(w * 0.5, h * 0.52, w * 0.07, h * 0.1, -0.5, 0, Math.PI * 2);
      c.fill();
    },
    // だ円に D
    daihatsu(c, w, h) {
      c.fillStyle = "#c8141e";
      c.beginPath();
      c.ellipse(w / 2, h / 2, w * 0.46, h * 0.4, 0, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = CHROME;
      c.lineWidth = h * 0.05;
      c.stroke();
      c.strokeStyle = "#fff";
      c.lineWidth = h * 0.13;
      c.lineCap = "butt";
      c.beginPath();
      c.moveTo(w * 0.3, h * 0.3);
      c.lineTo(w * 0.52, h * 0.3);
      c.quadraticCurveTo(w * 0.74, h * 0.32, w * 0.72, h * 0.5);
      c.quadraticCurveTo(w * 0.7, h * 0.7, w * 0.5, h * 0.7);
      c.lineTo(w * 0.3, h * 0.7);
      c.stroke();
    },
    // 文字のエンブレム
    isuzu(c, w, h) {
      label(c, "ISUZU", w / 2, h * 0.52, h * 0.8, { w: 900, fill: CHROME, stroke: CHROME_D, sw: 2, max: w * 0.96 });
    },
    // GR(G は白、R は赤。黒い板)
    gr(c, w, h) {
      c.fillStyle = "#101113";
      c.fillRect(0, 0, w, h);
      label(c, "G", w * 0.3, h * 0.54, h * 0.8, { w: 900, it: true, fill: "#f2f2f2" });
      label(c, "R", w * 0.7, h * 0.54, h * 0.8, { w: 900, it: true, fill: "#d81e2a" });
    },
  };
  // 金属の文字(車名)
  const badge = (text, o = {}) => (c, w, h) => label(c, text, w / 2, h * 0.54, h * (o.size || 0.82), { w: o.w || 800, it: o.it, fill: o.fill || CHROME, stroke: o.stroke === undefined ? "#4c5258" : o.stroke, sw: 2, max: w * 0.96, jp: o.jp });
  // ナンバープレート。kind: w3/w5/w4(白。3・5・4ナンバー) y5/y4(軽。黄色) g5/g4(事業用。緑)
  const AREA = ["品川", "練馬", "世田谷", "杉並", "足立", "板橋", "江東", "多摩", "葛飾", "八王子"];
  function plateArt(kind, rnd) {
    return (c, w, h) => {
      const yel = kind[0] === "y", grn = kind[0] === "g";
      const bg = yel ? "#f1c40f" : grn ? "#17663f" : "#f3f3ee", fg = yel ? "#151515" : grn ? "#f4f4f0" : "#17573a";
      c.fillStyle = "#8d9296";
      c.fillRect(0, 0, w, h);
      c.fillStyle = bg;
      c.beginPath();
      c.moveTo(6, 2);
      c.arcTo(w - 2, 2, w - 2, h - 2, 6);
      c.arcTo(w - 2, h - 2, 2, h - 2, 6);
      c.arcTo(2, h - 2, 2, 2, 6);
      c.arcTo(2, 2, w - 2, 2, 6);
      c.closePath();
      c.fill();
      const cls = { 3: 300, 5: 500, 4: 400 }[kind[1]] + (yel ? 80 + Math.floor(rnd() * 3) : Math.floor(rnd() * 40));
      const area = AREA[Math.floor(rnd() * AREA.length)];
      label(c, area, w * 0.37, h * 0.25, h * 0.27, { jp: true, w: 700, fill: fg, max: w * 0.3 });
      label(c, String(cls), w * 0.66, h * 0.25, h * 0.27, { w: 700, fill: fg });
      const kana = grn ? "あいうえかきくけこを" : "さすせそたちつてとなにぬねのはひふほまみむめもやゆらりるろ";
      label(c, kana[Math.floor(rnd() * kana.length)], w * 0.12, h * 0.68, h * 0.26, { jp: true, w: 700, fill: fg });
      const n = rnd() < 0.85 ? 1000 + Math.floor(rnd() * 9000) : 1 + Math.floor(rnd() * 999);
      const s = n >= 1000 ? String(n).slice(0, 2) + "-" + String(n).slice(2) : n >= 100 ? "・" + String(n)[0] + " " + String(n).slice(1) : "・・ " + (n >= 10 ? String(n) : "・" + n);
      label(c, s, w * 0.6, h * 0.66, h * 0.5, { w: 900, fill: fg, max: w * 0.7 });
      c.fillStyle = "#b9bdc0";
      for (const bx of [0.2, 0.8]) (c.beginPath(), c.arc(w * bx, h * 0.11, 3, 0, 7), c.fill());
    };
  }
  // ホイールの柄(正面から見た絵。スポークのすき間は透明にして、奥の暗い所を見せる)
  // o: n 本数 / style "spoke"(まっすぐ) "twin"(2本組) "slant"(ななめ) "cap"(樹脂のふた) "steel"(鉄のホイール) / face・dark 色 / hub 真ん中の大きさ
  function wheelArt(o) {
    return (c, w, h) => {
      const R = w / 2 - 1, cx = w / 2, cy = h / 2, n = o.n || 5, face = o.face || "#c9ced3", dark = o.dark || "#2a2c30";
      c.translate(cx, cy);
      const disc = (r, col) => (c.beginPath(), c.arc(0, 0, r, 0, Math.PI * 2), (c.fillStyle = col), c.fill());
      if (o.style === "cap" || o.style === "steel") {
        disc(R, o.style === "steel" ? o.rim || "#1a1b1d" : face);
        disc(R * 0.93, face);
        // 穴(ふたの飾りの穴・鉄ホイールの丸い穴)
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2;
          c.save();
          c.rotate(a);
          c.fillStyle = dark;
          if (o.slot) {
            c.beginPath();
            c.moveTo(-R * 0.08, -R * 0.42);
            c.lineTo(R * 0.08, -R * 0.42);
            c.lineTo(R * 0.15, -R * 0.82);
            c.lineTo(-R * 0.15, -R * 0.82);
            c.closePath();
            c.fill();
          } else (c.beginPath(), c.ellipse(0, -R * 0.66, R * (o.hole || 0.1), R * (o.holeL || 0.13), 0, 0, Math.PI * 2), c.fill());
          c.restore();
        }
        disc(R * (o.hub || 0.3), o.hubCol || face);
        c.strokeStyle = "rgba(0,0,0,0.35)";
        c.lineWidth = 1.5;
        c.beginPath();
        c.arc(0, 0, R * (o.hub || 0.3), 0, Math.PI * 2);
        c.stroke();
        // ナット
        if (o.nuts) for (let k = 0; k < o.nuts; k++) ((c.fillStyle = "#8d9296"), c.beginPath(), c.arc(Math.cos((k / o.nuts) * 6.283) * R * 0.2, Math.sin((k / o.nuts) * 6.283) * R * 0.2, R * 0.035, 0, 7), c.fill());
      } else {
        // リム(外の輪)
        c.lineWidth = R * 0.1;
        c.strokeStyle = o.rim || face;
        c.beginPath();
        c.arc(0, 0, R * 0.95, 0, Math.PI * 2);
        c.stroke();
        const sp = (wd0, wd1, sl) => {
          c.beginPath();
          c.moveTo(-wd0, -R * 0.14);
          c.lineTo(wd0, -R * 0.14);
          c.lineTo(wd1 + sl, -R * 0.93);
          c.lineTo(-wd1 + sl, -R * 0.93);
          c.closePath();
          c.fill();
        };
        for (let k = 0; k < n; k++) {
          c.save();
          c.rotate((k / n) * Math.PI * 2);
          if (o.style === "twin") {
            for (const s of [-1, 1]) {
              c.save();
              c.rotate(s * (o.gap || 0.16));
              c.fillStyle = o.edge || dark;
              sp(R * 0.075, R * 0.07, 0);
              c.fillStyle = face;
              sp(R * 0.05, R * 0.045, 0);
              c.restore();
            }
          } else {
            const wd = R * (o.wd || 0.1), sl = o.style === "slant" ? R * 0.22 : 0;
            c.fillStyle = o.edge || dark;
            sp(wd * 1.25, wd * 1.1, sl);
            c.fillStyle = face;
            sp(wd * 0.85, wd * 0.72, sl);
          }
          c.restore();
        }
        disc(R * (o.hub || 0.2), o.edge || dark);
        disc(R * (o.hub || 0.2) * 0.8, o.hubCol || face);
      }
      if (o.cap) disc(R * 0.09, o.cap);
    };
  }

  // ---------- 形をためる入れ物(位置・向き・色・絵の位置)。slot は「車体の色(0)・屋根の色(1)」で、色ちがいを作るときに差しかえる ----------
  function Buf() {
    this.p = [];
    this.n = [];
    this.c = [];
    this.u = [];
    this.s = [];
    this.a = null; // ガラスだけ: 透けにくさ(色の4つ目)
  }
  Buf.prototype.vert = function (x, y, z, nx, ny, nz, col, u, v, slot) {
    this.p.push(x, y, z);
    this.n.push(nx, ny, nz);
    this.c.push(col[0], col[1], col[2]);
    this.u.push(u, v);
    this.s.push(slot == null ? -1 : slot);
    if (this.a) this.a.push(col[3] == null ? 1 : col[3]);
  };
  Buf.prototype.count = function () {
    return this.p.length / 9;
  };

  let THREE = null, AT = null, tmpN = null, tmpV = null, latheFlip = null;
  // three.js の形(箱・円柱など)を、置き場所 m で入れる。o: col 色 / slot / uv [u0,v0,u1,v1](絵を貼る)
  function addGeo(buf, geo, m, o = {}) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, col = o.col || [1, 1, 1], uv = o.uv;
    if (m) tmpN.getNormalMatrix(m);
    for (let i0 = 0; i0 < P.count; i0++) {
      const i = o.flip ? i0 - (i0 % 3) + [0, 2, 1][i0 % 3] : i0; // flip: 面の表と裏を入れかえる
      tmpV.fromBufferAttribute(P, i);
      if (m) tmpV.applyMatrix4(m);
      const x = tmpV.x, y = tmpV.y, z = tmpV.z;
      tmpV.fromBufferAttribute(N, i);
      if (m) tmpV.applyMatrix3(tmpN).normalize();
      let u = AT.white[0], v = AT.white[1];
      if (uv && U) (u = lerp(uv[0], uv[2], U.getX(i))), (v = lerp(uv[1], uv[3], U.getY(i)));
      buf.vert(x, y, z, tmpV.x, tmpV.y, tmpV.z, col, u, v, o.slot);
    }
    if (g !== geo) g.dispose();
  }
  const M4 = (x, y, z, rx, ry, rz, sx, sy, sz) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)), new THREE.Vector3(sx == null ? 1 : sx, sy == null ? (sx == null ? 1 : sx) : sy, sz == null ? (sx == null ? 1 : sx) : sz));
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);

  // ---------- 貼り絵に使う形(見る向きの平面の上の、へこみのない多角形) ----------
  const ccw = (p) => {
    let a = 0;
    for (let i = 0; i < p.length; i++) {
      const q = p[(i + 1) % p.length];
      a += p[i][0] * q[1] - q[0] * p[i][1];
    }
    return a < 0 ? p.slice().reverse() : p;
  };
  const rect = (a0, b0, a1, b1) => [[a0, b0], [a1, b0], [a1, b1], [a0, b1]];
  const ell = (cx, cy, rx, ry, n = 14) => Array.from({ length: n }, (_, k) => [cx + Math.cos((k / n) * 6.2832) * rx, cy + Math.sin((k / n) * 6.2832) * ry]);
  // 角を丸めた四角
  const rrect = (a0, b0, a1, b1, r, n = 3) => {
    const out = [];
    for (const [cx, cy, s] of [[a1 - r, b1 - r, 0], [a0 + r, b1 - r, 1], [a0 + r, b0 + r, 2], [a1 - r, b0 + r, 3]])
      for (let k = 0; k <= n; k++) {
        const a = ((s + k / n) * Math.PI) / 2;
        out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
      }
    return out;
  };
  // 線(幅 w)
  const seg = (a0, b0, a1, b1, w) => {
    const dx = a1 - a0, dy = b1 - b0, l = Math.hypot(dx, dy) || 1, nx = (-dy / l) * w * 0.5, ny = (dx / l) * w * 0.5;
    return [[a0 - nx, b0 - ny], [a1 - nx, b1 - ny], [a1 + nx, b1 + ny], [a0 + nx, b0 + ny]];
  };
  // 折れ線(幅 w)→ 線の列
  const path = (pts, w) => pts.slice(1).map((p, i) => seg(pts[i][0], pts[i][1], p[0], p[1], w));
  // 輪(内 r0・外 r1。角度 t0〜t1)→ 四角の列
  const ring = (cx, cy, r0, r1, n = 16, t0 = 0, t1 = Math.PI * 2, ky = 1) => {
    const out = [];
    for (let k = 0; k < n; k++) {
      const a = lerp(t0, t1, k / n), b = lerp(t0, t1, (k + 1) / n);
      out.push([[cx + Math.cos(a) * r0, cy + Math.sin(a) * r0 * ky], [cx + Math.cos(a) * r1, cy + Math.sin(a) * r1 * ky], [cx + Math.cos(b) * r1, cy + Math.sin(b) * r1 * ky], [cx + Math.cos(b) * r0, cy + Math.sin(b) * r0 * ky]]);
    }
    return out;
  };

  // ---------- 車体: 断面をつないで作る ----------
  // S の中身(長さはメートル。xf = 前の端からの距離):
  //   L 全長 / top 上の線(真ん中) / belt 肩の線(窓の下・フェンダーの上) / bot 下の線 / plan 上から見た半分の幅(いちばん広い高さ)
  //   shoulder 肩で内へ入る幅 / lean 窓の傾き(度) / crown 屋根の丸み / sweep・sweepR 前・後ろのガラスの、上から見た丸み
  //   rail 屋根のふち(柱)の太さ / zone { cowl 前ガラスの下, rf 屋根の前, rr 屋根の後ろ, gb 後ろガラスの下 }
  //   dlo 横の窓 [[xf0, xf1, 濃い色か], …] / axle [前, 後ろ] の xf / tyre { r, w } / gap タイヤと車体のすき間
  const NP = 12, R = 22, BODY = 0, ROOF = 1, BLACK = 2, GLASS = 3, GLASSP = 4, UNDER = 5;
  function makeBody(S) {
    const L = S.L, len = S.len || L, top = curve(S.top), belt = curve(S.belt), bot = curve(S.bot), plan = curve(S.plan), sh = curve(S.shoulder == null ? 0.02 : S.shoulder), leanF = curve(S.lean == null ? 18 : S.lean);
    const Z = S.zone, crown = S.crown == null ? 0.02 : S.crown, sweep = S.sweep == null ? 0.14 : S.sweep, sweepR = S.sweepR == null ? 0.08 : S.sweepR, rail = S.rail || 0.055, wy = S.wy || 0.5;
    const tyr = S.tyre.r, gap = S.gap == null ? 0.06 : S.gap, Ra = (i) => (S.tyreR && i ? S.tyreR.r : tyr) + gap, flare = S.flare || [0, 0];
    const archY = (xf) => {
      let y = 0;
      S.axle.forEach((xa, i) => {
        const d = Math.abs(xf - xa), ra = Ra(i);
        if (d < ra) y = Math.max(y, (S.tyreR && i ? S.tyreR.r : tyr) + Math.sqrt(ra * ra - d * d));
      });
      return y;
    };
    // 断面(右半分の 12 点。[z, y] を下の真ん中から上の真ん中へ)。carve = タイヤの所をくりぬく
    function sec(xf, carve = true) {
      const yT = top(xf), yB = bot(xf);
      let wF = plan(xf);
      S.axle.forEach((xa, i) => (wF += flare[i] * Math.exp(-(((xf - xa) / 0.4) ** 2))));
      // 肩の線は、ふつう上の線より下。valley の車(前のフェンダーがボンネットより高い車)は、ボンネットの所だけ肩のほうが高くてよい
      const wS = Math.max(0.03, wF - sh(xf)), yS = S.valley && Z && xf < Z.cowl - 0.05 ? belt(xf) : Math.min(belt(xf), yT - 0.004);
      const sl = Math.abs(top(xf + 0.012) - top(xf - 0.012)) / 0.024;
      const zw = Z ? bump(xf, Z.cowl - 0.02, Z.rf + 0.06, 0.05) * sweep + bump(xf, Z.rr - 0.06, Z.gb + 0.02, 0.05) * sweepR : 0;
      const drop = Math.min(sl * zw, Math.max(0, yT - yS - 0.012));
      const yE = yT - drop, gh = Math.max(0, yE - yS), g = ss(0.03, 0.2, gh), tl = Math.tan((leanF(xf) * Math.PI) / 180);
      const wR = Math.max(0.025, wS - tl * gh - 0.012 * g), cr = crown * g, up = drop + cr, k = Math.min(1, Math.max(0.05, yS - yB) / 0.3);
      const yW = yB + (yS - yB) * wy, rl = Math.min(rail, gh * 0.5), dT = yT - yS;
      const P = new Float64Array(NP * 2);
      const set = (i, z, y) => ((P[i * 2] = z), (P[i * 2 + 1] = y));
      set(0, 0, yB);
      set(1, wF * 0.78, yB);
      set(2, wF - 0.03 * k, yB + 0.06 * k);
      set(3, wF, yW);
      set(4, wS + (wF - wS) * 0.45, yS - (yS - yW) * 0.28);
      // ボンネット・トランクの形(g=0)と、客室の形(g=1)を、高さに合わせて混ぜる
      const mix = (i, hz, hy, cz, cy) => set(i, lerp(hz, cz, g), lerp(hy, cy, g));
      mix(5, wS, yS - 0.05 * k, wS, yS);
      mix(6, wS * 0.985, yS - 0.014 * k, wR + tl * rl + 0.003, yE - rl - 0.004);
      mix(7, wS * 0.93, yS, wR, yE - 0.004);
      mix(8, wS * 0.84, yS + dT * 0.2, wR * 0.93, yE + up * 0.22);
      mix(9, wS * 0.66, yS + dT * 0.62, wR * 0.72, yE + up * 0.6);
      mix(10, wS * 0.36, yS + dT * 0.93, wR * 0.4, yE + up * 0.9);
      set(11, 0, yT + cr);
      if (carve) {
        const ya = Math.min(archY(xf), yS - 0.04);
        if (ya > yB) {
          // ふち(車体の横の面が、アーチの高さと交わる所)の幅
          let zl = P[4];
          for (let i = 2; i < 5; i++)
            if (P[i * 2 + 1] <= ya && P[i * 2 + 3] >= ya) {
              const t = (ya - P[i * 2 + 1]) / (P[i * 2 + 3] - P[i * 2 + 1] || 1e-9);
              zl = lerp(P[i * 2], P[i * 2 + 2], t);
            }
          if (P[5] > ya) zl = P[4];
          for (let i = 0; i < 5; i++) if (P[i * 2 + 1] < ya) (P[i * 2 + 1] = ya), i >= 2 && (P[i * 2] = zl);
        }
      }
      return P;
    }
    // 断面を置く場所(前の端・後ろの端・タイヤのまわり・窓や柱の境目は細かく)
    const xs = [];
    // len = 断面をつなぐ長さ(トラックは運転席だけを作るので、全長より短い)
    const put = (x, pr) => x >= 0 && x <= len && xs.push([x, pr]);
    for (const e of [0, 0.006, 0.016, 0.03, 0.05, 0.075, 0.105, 0.14]) (put(e, 1), put(len - e, 1));
    for (let x = 0.19; x < len - 0.16; x += S.step || 0.105) put(x, 0);
    S.axle.forEach((xa, i) => {
      const ra = Ra(i);
      for (let k = 0; k <= 12; k++) put(xa - ra * Math.cos((k / 12) * Math.PI), 2);
      put(xa - ra - 0.025, 2);
      put(xa + ra + 0.025, 2);
    });
    // ガラスのまわりに残す、車体の色のふち(後ろが立った箱形の車は、後ろのガラスにふちを取らない)
    const mW = 0.02, mR0 = Z && Z.flatRear ? 0 : mW * 1.5, mR1 = Z && Z.flatRear ? 0 : mW;
    if (Z) for (const e of [Z.cowl, Z.cowl + mW, Z.rf - mW * 1.5, Z.rf, Z.rr, Z.rr + mR0, Z.gb - mR1, Z.gb]) put(e, 3);
    for (const d of S.dlo || []) (put(d[0], 3), put(d[1], 3));
    for (const d of S.cuts || []) put(d, 3);
    xs.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
    const st = [];
    for (const [x, pr] of xs) {
      const last = st[st.length - 1];
      if (last && x - last[0] < 0.014) {
        if (pr > last[1]) (last[0] = x), (last[1] = pr);
        continue;
      }
      st.push([x, pr]);
    }
    // 後ろ(x が小さい)から前へ並べる
    const XF = st.map((e) => e[0]).reverse(), ns = XF.length, P = new Float64Array((ns * R + 2) * 3), SEC = [];
    for (let i = 0; i < ns; i++) {
      const q = sec(XF[i]), x = L / 2 - XF[i];
      SEC.push(q);
      for (let j = 0; j < R; j++) {
        const k = j < NP ? j : R - j, o = (i * R + j) * 3;
        P[o] = x;
        P[o + 1] = q[k * 2 + 1];
        P[o + 2] = j < NP ? q[k * 2] : -q[k * 2];
      }
    }
    // 端のふた(真ん中の1点へ集める)
    const capR = ns * R, capF = ns * R + 1;
    (P[capR * 3] = L / 2 - len - (S.capBulge || 0.004)), (P[capR * 3 + 1] = (SEC[0][1] + SEC[0][23]) / 2);
    (P[capF * 3] = L / 2 + (S.capBulge || 0.004)), (P[capF * 3 + 1] = (SEC[ns - 1][1] + SEC[ns - 1][23]) / 2);
    // 面の種類
    const inAny = (list, a, b) => (list || []).find((d) => a >= d[0] - 1e-6 && b <= d[1] + 1e-6);
    function classOf(xa, xb, s) {
      // xa < xb は xf(前からの距離)
      if (s <= 1) return UNDER;
      if (s <= 4) return S.sill && s === 2 ? BLACK : BODY;
      const cab = Z && xa >= Z.cowl - 1e-6 && xb <= Z.gb + 1e-6;
      if (s === 5) {
        const d = inAny(S.dlo, xa, xb);
        if (d) return d[2] ? GLASSP : GLASS;
        if (cab && inAny(S.blackPillar, xa, xb)) return BLACK;
        return BODY;
      }
      if (s === 6) {
        if (cab && inAny(S.blackRail, xa, xb)) return BLACK;
        return cab && S.twoTone && xa >= Z.cowl + 0.3 ? ROOF : BODY;
      }
      if (!Z) return BODY;
      if (xa >= Z.cowl + mW - 1e-6 && xb <= Z.rf - mW * 1.5 + 1e-6) return GLASS;
      // 後ろのガラス。ななめに寝た後ろ姿の車は、ガラスの両わきに車体の色のふちを残す(柱が太く見える)
      if (xa >= Z.rr + mR0 - 1e-6 && xb <= Z.gb - mR1 + 1e-6 && (Z.flatRear || s >= 8)) return S.rearPriv ? GLASSP : GLASS;
      if (xa >= Z.rf - mW * 1.5 - 1e-6 && xb <= Z.rr + mR0 + 1e-6) return ROOF;
      if (S.twoTone && xa >= Z.cowl && xb <= Z.gb) return ROOF;
      return BODY;
    }
    const T = []; // 三角形: [a, b, c, 種類, 帯の番号, 左右]
    for (let i = 0; i < ns - 1; i++) {
      const xa = XF[i + 1], xb = XF[i]; // i+1 のほうが前(xf が小さい)
      for (let j = 0; j < R; j++) {
        const s = j < NP - 1 ? j : R - 1 - j, sd = j < NP - 1 ? 1 : -1, cls = classOf(xa, xb, s);
        const v00 = i * R + j, v01 = i * R + ((j + 1) % R), v10 = (i + 1) * R + j, v11 = (i + 1) * R + ((j + 1) % R);
        T.push([v00, v10, v11, cls, s, sd], [v00, v11, v01, cls, s, sd]);
      }
    }
    for (let j = 0; j < R; j++) {
      T.push([capR, j, (j + 1) % R, S.capRear == null ? BODY : S.capRear, -1, 0], [capF, (ns - 1) * R + ((j + 1) % R), (ns - 1) * R + j, BODY, -1, 0]);
    }
    // なめらかな向き(面の向きを、頂点ごとに面積の重みで平均する)
    const N = new Float64Array(P.length), FN = new Float64Array(T.length * 3);
    T.forEach((t, k) => {
      const a = t[0] * 3, b = t[1] * 3, c = t[2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
      (FN[k * 3] = nx / l), (FN[k * 3 + 1] = ny / l), (FN[k * 3 + 2] = nz / l);
      for (const q of [a, b, c]) (N[q] += nx), (N[q + 1] += ny), (N[q + 2] += nz);
    });
    for (let i = 0; i < N.length; i += 3) {
      const l = Math.hypot(N[i], N[i + 1], N[i + 2]);
      if (l > 1e-12) (N[i] /= l), (N[i + 1] /= l), (N[i + 2] /= l);
      else N[i + 1] = 1;
    }
    const B = { S, L, P, N, T, FN, sec, top, belt, bot, plan, XF };
    // 車体の面を、入れ物へ入れる(塗装 → body、ガラス → glass、下まわり → trim)
    B.emit = (body, glass, trim) => {
      const W0 = AT.white, GC = [1, 1, 1, 1], GP = [0.42, 0.44, 0.48, 1.5], UC = rgb(0x0b0b0c), BK = rgb(0x0a0a0b);
      for (const t of T) {
        const cls = t[3];
        if (cls === UNDER && S.noUnder) continue;
        const buf = cls === GLASS || cls === GLASSP ? glass : cls === UNDER ? trim : body;
        const col = cls === GLASS ? GC : cls === GLASSP ? GP : cls === UNDER ? UC : cls === BLACK ? BK : [1, 1, 1];
        const slot = cls === BODY ? 0 : cls === ROOF ? 1 : -1;
        for (let q = 0; q < 3; q++) {
          const o = t[q] * 3;
          buf.vert(P[o], P[o + 1], P[o + 2], N[o], N[o + 1], N[o + 2], col, W0[0], W0[1], slot);
        }
      }
    };
    // 見る向き view での、平面の上の位置 [a, b]。sd = 左右(+1 右 / -1 左)
    const proj = (view, sd, x, y, z) => {
      const xf = L / 2 - x;
      if (view === "front" || view === "rear") return [z * sd, y];
      if (view === "top") return [xf, z * sd];
      if (view === "side") return [xf, y];
      if (view === "wrapF") return [z * sd + xf, y];
      return [z * sd + (len - xf), y]; // wrapR
    };
    const facing = (view, sd, k, o) => {
      const nx = FN[k * 3], ny = FN[k * 3 + 1], nz = FN[k * 3 + 2] * sd;
      if (view === "front") return nx > 0.1;
      if (view === "rear") return nx < -0.1;
      if (view === "top") return ny > (o.ny == null ? 0.15 : o.ny);
      if (view === "side") return nz > 0.1;
      if (view === "wrapF") return ny > -0.7 && (nx > 0.05 || nz > 0.05) && nx > -0.4;
      return ny > -0.7 && (nx < -0.05 || nz > 0.05) && nx < 0.4;
    };
    const okCls = (cls, on) => (on === "all" ? cls !== UNDER : on === "glass" ? cls === GLASS || cls === GLASSP : cls <= BLACK);
    // 見る向きごとに、三角形の「平面の上の位置」と「その向きから見えるか」を1回だけ計算して覚えておく(貼り絵は何百枚もあるので)
    const VC = new Map();
    const viewOf = (view, sd, o) => {
      const sided = view === "side" || view === "wrapF" || view === "wrapR", depth = o.depth == null ? (view === "wrapF" || view === "wrapR" ? 1.3 : 0.9) : o.depth, key = view + sd + "|" + depth + "|" + (o.ny == null ? "" : o.ny);
      let c = VC.get(key);
      if (c) return c;
      const n = T.length;
      c = { ok: new Uint8Array(n), ab: new Float64Array(n * 6), bb: new Float64Array(n * 4) };
      for (let k = 0; k < n; k++) {
        const t = T[k];
        if (t[3] === UNDER || !facing(view, sd, k, o) || (sided && t[5] === -sd)) continue;
        let ok = true, a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
        for (let q = 0; q < 3; q++) {
          const i3 = t[q] * 3, x = P[i3], y = P[i3 + 1], z = P[i3 + 2], xf = L / 2 - x;
          if ((view === "front" || view === "wrapF") && xf > depth) ok = false;
          if ((view === "rear" || view === "wrapR") && xf < len - depth) ok = false;
          if (sided && z * sd < -1e-6) ok = false;
          const ab = proj(view, sd, x, y, z);
          (c.ab[k * 6 + q * 2] = ab[0]), (c.ab[k * 6 + q * 2 + 1] = ab[1]);
          (a0 = Math.min(a0, ab[0])), (a1 = Math.max(a1, ab[0])), (b0 = Math.min(b0, ab[1])), (b1 = Math.max(b1, ab[1]));
        }
        if (!ok) continue;
        c.ok[k] = 1;
        (c.bb[k * 4] = a0), (c.bb[k * 4 + 1] = a1), (c.bb[k * 4 + 2] = b0), (c.bb[k * 4 + 3] = b1);
      }
      VC.set(key, c);
      return c;
    };
    // 貼り絵: へこみのない多角形 poly(view の平面の上)を、車体の面にそわせて切り出し、少し浮かせて buf へ入れる。
    // o: col 色 / slot / eps 浮かせる高さ / mirror 左右両方 / side 片側だけ / on "paint"|"glass"|"all" / depth 前後の端からの範囲 /
    //    uv [u0,v0,u1,v1] と box [a0,b0,a1,b1](絵を貼る範囲) / flip 絵を左右逆に
    B.skin = (buf, view, poly0, o = {}) => {
      const poly = ccw(poly0), np = poly.length, col = o.col || [1, 1, 1], eps = o.eps == null ? 0.004 : o.eps, on = o.on || "paint", sided = view === "side" || view === "wrapF" || view === "wrapR";
      let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
      for (const p of poly) ((a0 = Math.min(a0, p[0])), (a1 = Math.max(a1, p[0])), (b0 = Math.min(b0, p[1])), (b1 = Math.max(b1, p[1])));
      for (const sd of o.side ? [o.side] : sided || o.mirror ? [1, -1] : [1]) {
        const vc = viewOf(view, sd, o), bb = vc.bb, ab = vc.ab;
        for (let k = 0; k < T.length; k++) {
          if (!vc.ok[k] || bb[k * 4 + 1] < a0 || bb[k * 4] > a1 || bb[k * 4 + 3] < b0 || bb[k * 4 + 2] > b1) continue;
          const t = T[k];
          if (!okCls(t[3], on)) continue;
          // 三角形の3点(平面の上の位置と、3つの角の重み)
          let sub = [[ab[k * 6], ab[k * 6 + 1], 1, 0, 0], [ab[k * 6 + 2], ab[k * 6 + 3], 0, 1, 0], [ab[k * 6 + 4], ab[k * 6 + 5], 0, 0, 1]];
          // 多角形の辺で、順に切る
          for (let e = 0; e < np && sub.length; e++) {
            const A = poly[e], Bq = poly[(e + 1) % np], ex = Bq[0] - A[0], ey = Bq[1] - A[1], out = [];
            for (let i = 0; i < sub.length; i++) {
              const p = sub[i], q = sub[(i + 1) % sub.length];
              const dp = ex * (p[1] - A[1]) - ey * (p[0] - A[0]), dq = ex * (q[1] - A[1]) - ey * (q[0] - A[0]);
              if (dp >= 0) out.push(p);
              if (dp >= 0 !== dq >= 0) {
                const tt = dp / (dp - dq);
                out.push([lerp(p[0], q[0], tt), lerp(p[1], q[1], tt), lerp(p[2], q[2], tt), lerp(p[3], q[3], tt), lerp(p[4], q[4], tt)]);
              }
            }
            sub = out;
          }
          if (sub.length < 3) continue;
          const ia = t[0] * 3, ib = t[1] * 3, ic = t[2] * 3;
          const out = sub.map((p) => {
            const w0 = p[2], w1 = p[3], w2 = p[4];
            let nx = N[ia] * w0 + N[ib] * w1 + N[ic] * w2, ny = N[ia + 1] * w0 + N[ib + 1] * w1 + N[ic + 1] * w2, nz = N[ia + 2] * w0 + N[ib + 2] * w1 + N[ic + 2] * w2;
            const l = Math.hypot(nx, ny, nz) || 1;
            (nx /= l), (ny /= l), (nz /= l);
            let u = AT.white[0], v = AT.white[1];
            if (o.uv) {
              const bx = o.box || [a0, b0, a1, b1];
              let fu = (p[0] - bx[0]) / (bx[2] - bx[0]);
              if (o.flip) fu = 1 - fu;
              (u = lerp(o.uv[0], o.uv[2], clamp(fu, 0, 1))), (v = lerp(o.uv[1], o.uv[3], clamp((p[1] - bx[1]) / (bx[3] - bx[1]), 0, 1)));
            }
            return [P[ia] * w0 + P[ib] * w1 + P[ic] * w2 + nx * eps, P[ia + 1] * w0 + P[ib + 1] * w1 + P[ic + 1] * w2 + ny * eps, P[ia + 2] * w0 + P[ib + 2] * w1 + P[ic + 2] * w2 + nz * eps, nx, ny, nz, u, v];
          });
          for (let i = 1; i + 1 < out.length; i++) for (const q of [out[0], out[i], out[i + 1]]) buf.vert(q[0], q[1], q[2], q[3], q[4], q[5], col, q[6], q[7], o.slot);
        }
      }
    };
    // 車体の面の上の1点(view の平面で (a, b) の所)。返すのは { p: [x,y,z], n: [nx,ny,nz] }。無ければ null
    B.probe = (view, a, b, o = {}) => {
      const sd = o.side || 1, on = o.on || "all", vc = viewOf(view, sd, o), bb = vc.bb;
      let best = null, bd = -1e9;
      for (let k = 0; k < T.length; k++) {
        if (!vc.ok[k] || bb[k * 4 + 1] < a || bb[k * 4] > a || bb[k * 4 + 3] < b || bb[k * 4 + 2] > b) continue;
        const t = T[k];
        if (!okCls(t[3], on)) continue;
        const q = [[vc.ab[k * 6], vc.ab[k * 6 + 1]], [vc.ab[k * 6 + 2], vc.ab[k * 6 + 3]], [vc.ab[k * 6 + 4], vc.ab[k * 6 + 5]]];
        const d = (q[1][1] - q[2][1]) * (q[0][0] - q[2][0]) + (q[2][0] - q[1][0]) * (q[0][1] - q[2][1]);
        if (Math.abs(d) < 1e-12) continue;
        const w0 = ((q[1][1] - q[2][1]) * (a - q[2][0]) + (q[2][0] - q[1][0]) * (b - q[2][1])) / d, w1 = ((q[2][1] - q[0][1]) * (a - q[2][0]) + (q[0][0] - q[2][0]) * (b - q[2][1])) / d, w2 = 1 - w0 - w1;
        if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
        const ia = t[0] * 3, ib = t[1] * 3, ic = t[2] * 3, pt = [0, 1, 2].map((i) => P[ia + i] * w0 + P[ib + i] * w1 + P[ic + i] * w2);
        // いちばん外側(見る側)の面を選ぶ
        const key = view === "front" || view === "wrapF" ? pt[0] : view === "rear" || view === "wrapR" ? -pt[0] : view === "top" ? pt[1] : pt[2] * sd;
        if (key > bd) {
          bd = key;
          const n = [0, 1, 2].map((i) => N[ia + i] * w0 + N[ib + i] * w1 + N[ic + i] * w2), l = Math.hypot(n[0], n[1], n[2]) || 1;
          best = { p: pt, n: n.map((v) => v / l) };
        }
      }
      return best;
    };
    // 平らな板(エンブレム・ナンバー・車名)を、車体の面の上に置く。uv = 絵の位置。o: tilt 面の傾きにどこまで合わせるか(0〜1) / eps
    B.plate = (buf, view, a, b, w, h, uv, o = {}) => {
      const hit = B.probe(view, a, b, o);
      if (!hit) return null;
      const ax = view === "front" || view === "wrapF" ? [1, 0, 0] : view === "rear" || view === "wrapR" ? [-1, 0, 0] : view === "top" ? [0, 1, 0] : [0, 0, o.side || 1];
      const tl = o.tilt == null ? 0.6 : o.tilt;
      let n = [0, 1, 2].map((i) => lerp(ax[i], hit.n[i], tl));
      const l = Math.hypot(n[0], n[1], n[2]) || 1;
      n = n.map((v) => v / l);
      const eps = o.eps == null ? 0.008 : o.eps, c = hit.p.map((v, i) => v + n[i] * eps);
      quadAt(buf, c, n, w, h, uv, Object.assign({ top: view === "top" }, o));
      return { p: c, n };
    };
    // 横の面の、高さ y での半分の幅
    B.sideZ = (xf, y) => {
      const q = sec(xf);
      for (let i = 2; i < 7; i++) if (q[i * 2 + 1] <= y && q[i * 2 + 3] >= y) return lerp(q[i * 2], q[i * 2 + 2], (y - q[i * 2 + 1]) / (q[i * 2 + 3] - q[i * 2 + 1] || 1e-9));
      return y < q[5] ? q[4] : q[14];
    };
    return B;
  }

  // 平らな板を1枚置く。c = 真ん中, n = 面の向き, w×h = 大きさ, uv = 絵の位置(無ければ色だけ)。文字が正しく読める向きに貼る
  function quadAt(buf, c, n, w, h, uv, o = {}) {
    // 右向き = 上 × 面の向き(上を向いた面は、車の前を上にする)
    const upW = o.top || Math.abs(n[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0], col = o.col || [1, 1, 1];
    let r = [upW[1] * n[2] - upW[2] * n[1], upW[2] * n[0] - upW[0] * n[2], upW[0] * n[1] - upW[1] * n[0]];
    const rl = Math.hypot(r[0], r[1], r[2]) || 1;
    r = r.map((v) => v / rl);
    const u = [n[1] * r[2] - n[2] * r[1], n[2] * r[0] - n[0] * r[2], n[0] * r[1] - n[1] * r[0]];
    if (!uv) uv = [AT.white[0], AT.white[1], AT.white[0], AT.white[1]];
    const V = (sx, sy, uu, vv) => buf.vert(c[0] + r[0] * sx * w * 0.5 + u[0] * sy * h * 0.5, c[1] + r[1] * sx * w * 0.5 + u[1] * sy * h * 0.5, c[2] + r[2] * sx * w * 0.5 + u[2] * sy * h * 0.5, n[0], n[1], n[2], col, uu, vv, o.slot);
    V(-1, -1, uv[0], uv[1]), V(1, -1, uv[2], uv[1]), V(1, 1, uv[2], uv[3]);
    V(-1, -1, uv[0], uv[1]), V(1, 1, uv[2], uv[3]), V(-1, 1, uv[0], uv[3]);
  }

  // ---------- 部品 ----------
  // タイヤとホイール。x, z = 置き場所(z は外側の面)。sd = 左右。t = { r 半径, w 幅, rim ホイールの半径 }
  function wheel(trim, x, zOut, sd, t, uv, o = {}) {
    const r = t.r, w = t.w, rr = t.rim, zc = zOut - sd * w * 0.5;
    const pts = [[rr * 0.96, -w * 0.5 + 0.012], [r - 0.028, -w * 0.5], [r, -w * 0.5 + 0.03], [r, w * 0.5 - 0.03], [r - 0.028, w * 0.5], [rr * 0.96, w * 0.5 - 0.012]].map((p) => new THREE.Vector2(p[0], p[1]));
    const lathe = new THREE.LatheGeometry(pts, 26);
    if (latheFlip == null) {
      // 回して作った形の面が外を向いているか(1回だけ調べる)
      const q = lathe.toNonIndexed().attributes.position, a = new THREE.Vector3(), b = new THREE.Vector3(), c2 = new THREE.Vector3();
      for (let i = 0; i < q.count && latheFlip == null; i += 3) {
        a.fromBufferAttribute(q, i), b.fromBufferAttribute(q, i + 1), c2.fromBufferAttribute(q, i + 2);
        const n = b.clone().sub(a).cross(c2.clone().sub(a));
        if (n.length() > 1e-9 && Math.abs(a.y) < w * 0.3) latheFlip = n.x * a.x + n.z * a.z < 0;
      }
      if (latheFlip == null) latheFlip = false;
    }
    addGeo(trim, lathe, M4(x, r, zc, Math.PI / 2, 0, 0), { col: rgb(0x121213), flip: latheFlip });
    lathe.dispose();
    const cg = new THREE.CircleGeometry(rr, 24), ry = sd > 0 ? 0 : Math.PI;
    addGeo(trim, cg, M4(x, r, zOut - sd * 0.085, 0, ry, 0), { col: rgb(0x08080a) }); // 奥(暗い)
    addGeo(trim, cg, M4(x, r, zOut - sd * 0.07, 0, ry, 0, 0.62), { col: rgb(o.disc || 0x5a5e63) }); // ブレーキの円盤
    if (o.caliper) addGeo(trim, box(rr * 0.5, rr * 0.3, 0.02), M4(x + rr * 0.33, r + rr * 0.3, zOut - sd * 0.062, 0, 0, -0.75), { col: rgb(o.caliper) });
    addGeo(trim, cg, M4(x, r, zOut - sd * (o.inset == null ? 0.022 : o.inset), 0, ry, 0), { uv, col: o.tint || [1, 1, 1] }); // 柄
    cg.dispose();
    if (o.dual) {
      // 後ろの2本組(内側のタイヤ)
      const l2 = new THREE.LatheGeometry(pts, 20);
      addGeo(trim, l2, M4(x, r, zc - sd * (w + 0.03), Math.PI / 2, 0, 0), { col: rgb(0x121213), flip: latheFlip });
      l2.dispose();
    }
  }
  // 室内: 床(暗い箱)・座席・ダッシュボード・ハンドル(右)・運転している人。
  // I.B(車体)を渡すと、屋根・ガラス・壁から物が突き出ないように、高さ・幅・前後の位置を車体に合わせる
  function interior(trim, I, rnd) {
    const dk = rgb(0x1b1c1f), seat = rgb(I.seat || 0x34363b), seat2 = rgb(I.seat2 || 0x2a2c30), B = I.B, roof = B ? B.top : null;
    const X = (xf) => I.L / 2 - xf;
    addGeo(trim, box(I.x1 - I.x0, I.floor - 0.2, I.w * 2), M4(X((I.x0 + I.x1) / 2), (I.floor + 0.2) / 2, 0), { col: dk });
    const rows = I.rows.map(([xf, n]) => [Math.min(xf, I.x1 - 0.44), n]); // 背もたれが、室内の後ろの壁から出ないように
    for (const [xf, n] of rows) {
      // 屋根やガラスから座席が突き出ないように、屋根の低い所では背もたれを低くする(ヘッドレストは入るときだけ)
      const room = roof ? roof(xf + 0.36) - 0.1 - I.floor : 9, hb = Math.max(0.16, Math.min(0.56, room - 0.02));
      for (let k = 0; k < n; k++) {
        const z = n === 1 ? I.w * 0.48 : n === 2 ? (k ? -1 : 1) * I.w * 0.48 : (k - 1) * I.w * 0.62;
        addGeo(trim, box(0.46, 0.13, n === 3 ? 0.4 : 0.44), M4(X(xf), I.floor + 0.06, z), { col: seat2 });
        addGeo(trim, box(0.11, hb, n === 3 ? 0.4 : 0.44), M4(X(xf + 0.26), I.floor + 0.08 + hb / 2, z, 0, 0, 0.16), { col: seat });
        if (room > 0.8) addGeo(trim, box(0.09, 0.16, 0.22), M4(X(xf + 0.33), I.floor + 0.73, z), { col: seat2 });
      }
    }
    const d = rows[0][0], zd = I.w * 0.48;
    // 運転している人の頭が屋根から出ないように、屋根の低い車では体を低くする
    const fl = roof ? Math.min(I.floor, roof(d + 0.02) - 0.16 - 0.82) : I.floor;
    // ダッシュボード: 上の面は窓の下の線より少し下・幅は車体の内側まで(前のガラスや横の窓から出ないように)
    const dTop = B ? Math.min(I.floor + 0.44, B.belt(I.dash) - 0.02) : I.floor + 0.44;
    const dHalf = B ? Math.min(I.w * 0.95, B.sideZ(I.dash - 0.12, dTop - 0.04) - 0.07) : I.w * 0.95;
    addGeo(trim, box(0.32, 0.2, dHalf * 2), M4(X(I.dash), dTop - 0.1, 0), { col: rgb(0x202226) });
    const tg = new THREE.TorusGeometry(0.17, 0.02, 5, 14);
    addGeo(trim, tg, M4(X(d - 0.42), Math.min(fl + 0.45, dTop + 0.14), zd, 0, Math.PI / 2, 0.35), { col: rgb(0x0e0f11) });
    tg.dispose();
    const cap = new THREE.CapsuleGeometry(0.17, 0.3, 3, 8), sp = new THREE.SphereGeometry(0.105, 10, 8), hair = new THREE.SphereGeometry(0.109, 10, 6, 0, 6.3, 0, 1.7);
    const shirt = [0x39445a, 0x5a3d3a, 0x3d4a3c, 0x6a6a6e, 0xd8d8d2, 0x23262b][Math.floor(rnd() * 6)], v0 = trim.p.length / 3;
    addGeo(trim, cap, M4(X(d + 0.06), fl + 0.42, zd, 0, 0, 0.1), { col: rgb(I.shirt || shirt) });
    addGeo(trim, sp, M4(X(d + 0.02), fl + 0.82, zd), { col: rgb(0xd9a27e) });
    addGeo(trim, hair, M4(X(d + 0.035), fl + 0.84, zd), { col: rgb(I.cap || 0x1a1512) });
    trim.driver = [v0, trim.p.length / 3]; // 運転している人の点の範囲(駐車場に置く車では、この分を外す)
    cap.dispose(), sp.dispose(), hair.dispose();
  }
  // ドアミラー(柄つき)。slot = 車体の色で塗るか(無ければ黒)
  function mirror(body, trim, x, y, z, sd, o = {}) {
    const g = new THREE.SphereGeometry(0.5, 10, 8);
    const sx = o.sx || 0.11, sy = o.sy || 0.13, sz = o.sz || 0.2;
    addGeo(o.black ? trim : body, g, M4(x, y, z + sd * sz * 0.5, 0, 0, 0, sx, sy, sz), o.black ? { col: rgb(0x0e0f10) } : { slot: 0 });
    addGeo(trim, box(0.012, sy * 0.72, sz * 0.78), M4(x - sx * 0.47, y, z + sd * sz * 0.5), { col: rgb(0x9fb0bf) }); // 鏡
    addGeo(trim, box(0.05, 0.035, Math.abs(o.arm || 0.06) + 0.04), M4(x + 0.01, y - sy * 0.3, z + sd * 0.0), { col: rgb(0x0c0d0e) });
    g.dispose();
  }

  // ---------- 車種を組み立てる道具 ----------
  // S(車体の線)から車体を作り、細部を描く関数をまとめて返す。
  //   f(view, 形, 色)   … つやなしの色の面(ライトの中・グリル・ドアの線など)
  //   gl(view, 形, 色)  … つやのある色の面(黒い飾り・車体と同じ色の部品。slot を渡すと車体の色)
  //   lit(view, 形, 色, 明るさ) … 夜に光る面(ヘッドライト・テールランプの光)
  //   stop(view, 形)    … ブレーキランプ
  //   em(view, a, b, 幅, 高さ, 絵) … エンブレム・車名の板
  const isList = (p) => Array.isArray(p[0][0]);
  function kit(S, parts, ctx) {
    const B = makeBody(S), { body, trim, glass, lamp, brake, plate } = parts, L = S.L;
    B.emit(body, glass, trim);
    const each = (polys, fn) => (isList(polys) ? polys : [polys]).forEach(fn);
    const K = { B, S, parts, ctx };
    K.f = (view, polys, hex, o = {}) => each(polys, (p) => B.skin(trim, view, p, Object.assign({ col: rgb(hex), eps: 0.0035 + 0.0025 * (o.z || 0) }, o)));
    K.gl = (view, polys, hex, o = {}) => each(polys, (p) => B.skin(body, view, p, Object.assign({ col: hex == null ? [1, 1, 1] : rgb(hex), eps: 0.003 + 0.0025 * (o.z || 0) }, o)));
    K.lit = (view, polys, hex, k = 2.2, o = {}) => each(polys, (p) => B.skin(lamp, view, p, Object.assign({ col: rgb(hex, k), eps: 0.011, on: "all" }, o)));
    K.stop = (view, polys, o = {}) => each(polys, (p) => B.skin(brake, view, p, Object.assign({ col: rgb(0xff2a18, 3), eps: 0.014, on: "all" }, o)));
    K.em = (view, a, b, w, h, uv, o = {}) => B.plate(o.buf || trim, view, a, b, w, h, uv, o);
    // ナンバー(前と後ろ)。kind = 絵の種類(w3 など)
    // fixed: ナンバーを細部と同じ形に入れる(描く回数を増やさない。そのかわり、1台ごとの番号にはならない。トラック用)
    K.plates = (kind, yF, yR, o = {}) => {
      const uv = ctx.PL[kind][Math.floor(ctx.rnd() * ctx.PL[kind].length)], plate = o.fixed ? trim : parts.plate;
      B.plate(plate, "front", o.zF || 0, yF, 0.33, 0.165, uv, { tilt: o.tilt == null ? 0.35 : o.tilt, eps: 0.014, on: "all" });
      // トラックは、後ろのナンバーを車台に付ける(rearAt = 置き場所)
      if (o.rearAt) quadAt(plate, o.rearAt, [-1, 0, 0], 0.33, 0.165, uv);
      else B.plate(plate, "rear", o.zR || 0, yR, 0.33, 0.165, uv, { tilt: o.tilt == null ? 0.35 : o.tilt, eps: 0.014, on: "all" });
    };
    // タイヤ4本と、タイヤハウスの奥の壁
    K.wheels = (uv, o = {}) => {
      S.axle.forEach((xf, i) => {
        const t = i && S.tyreR ? S.tyreR : S.tyre, tr = S.track[i] / 2, ra = t.r + (S.gap == null ? 0.06 : S.gap);
        for (const sd of [1, -1]) {
          wheel(trim, L / 2 - xf, sd * (tr + t.w / 2), sd, t, i && o.uvR ? o.uvR : uv, Object.assign({}, o, { dual: o.dual && i === 1 }));
          const cg = new THREE.CircleGeometry(ra + 0.02, 14, 0, Math.PI);
          addGeo(trim, cg, M4(L / 2 - xf, t.r - 0.02, sd * (tr - t.w / 2 - (o.dual && i ? t.w + 0.06 : 0.035)), 0, sd > 0 ? 0 : Math.PI, 0), { col: rgb(0x070708) });
          cg.dispose();
        }
      });
    };
    // 縦のドアの線(xf の所。y0〜y1)と、横の線
    K.vline = (xf, y0, y1, o = {}) => K.f("side", rect(xf - 0.005, y0, xf + 0.005, y1), 0x0a0a0b, Object.assign({ on: "all" }, o));
    K.hline = (x0, x1, y, o = {}) => K.f("side", rect(x0, y - 0.005, x1, y + 0.005), 0x0a0a0b, Object.assign({ on: "all" }, o));
    // ドアの取っ手(下に細い影の線を入れて、車体と同じ色でも見えるように)
    K.handle = (xf, y, o = {}) => {
      K.f("side", rect(xf - 0.08, y - 0.026, xf + 0.08, y - 0.017), 0x08080a, { z: 1, side: o.side });
      K.gl("side", rrect(xf - 0.075, y - 0.016, xf + 0.075, y + 0.016, 0.012, 2), o.hex === undefined ? null : o.hex, Object.assign({ slot: o.hex === undefined ? 0 : undefined, z: 2 }, o));
    };
    // 屋根の後ろの小さなアンテナ(サメのひれの形)
    K.fin = (xf) => {
      const cg = new THREE.ConeGeometry(0.05, 0.1, 8);
      addGeo(body, cg, M4(K.X(xf), B.top(xf) + 0.035, 0, 0, 0, 0.35, 2.2, 1, 0.55), { slot: 1 });
      cg.dispose();
    };
    // ワイパー(前のガラスの下)
    K.wipers = (y, z0 = 0.08, len = 0.5) => {
      K.f("front", seg(z0, y, z0 - len, y + 0.035, 0.018), 0x0b0b0c, { on: "all", z: 1, depth: 2 });
      K.f("front", seg(z0 + len * 0.95, y, z0 + 0.05, y + 0.045, 0.018), 0x0b0b0c, { on: "all", z: 1, depth: 2 });
    };
    K.X = (xf) => L / 2 - xf;
    return K;
  }

  // ---------- 車種 ----------
  // colors: [色, 屋根の色(2色のとき。無ければ null), 出やすさ, 名前]
  const MODELS = [];
  const def = (m) => MODELS.push(m);

  // ホンダ N-BOX(JF5。軽自動車・背の高い箱形): 3395 × 1475 × 1790mm、ホイールベース 2520、トレッド 1305、タイヤ 155/65R14
  def({
    id: "nbox", maker: "Honda", name: "N-BOX", jp: "ホンダ N-BOX", kind: "kei", plate: "y5", L: 3.395, W: 1.475, H: 1.79, share: 3,
    colors: [[0xf1f1ec, null, 3.2, "プラチナホワイト・パール"], [0x17181b, null, 1.8, "クリスタルブラック・パール"], [0x8e959b, null, 1.1, "ルナシルバー・メタリック"], [0xa9c3bf, null, 0.9, "フィヨルドミスト・パール"], [0xe9dcb4, null, 0.7, "オータムイエロー・パール"], [0xb9a48c, 0xf1f1ec, 0.6, "2トーン(ベージュ&ホワイト)"], [0x5a6068, null, 0.6, "メテオロイドグレー・メタリック"]],
    make(parts, ctx) {
      const S = {
        L: 3.395, axle: [0.585, 3.105], track: [1.305, 1.305], tyre: { r: 0.279, w: 0.155, rim: 0.19 }, gap: 0.05, twoTone: true,
        top: [[0, 0.64], [0.008, 0.76], [0.022, 0.86], [0.04, 0.912], [0.075, 0.938], [0.3, 0.97], [0.6, 1.005], [0.68, 1.025], [1.24, 1.7], [1.36, 1.762], [1.6, 1.783], [2.1, 1.79], [2.9, 1.778], [3.25, 1.765], [3.335, 1.752], [3.352, 1.7], [3.38, 1.08], [3.388, 0.93], [3.392, 0.64], [3.395, 0.5]],
        belt: [[0, 0.64], [0.022, 0.85], [0.06, 0.91], [0.3, 0.948], [0.68, 0.98], [1.0, 0.975], [3.2, 0.975], [3.395, 0.95]],
        bot: [[0, 0.3], [0.012, 0.25], [0.05, 0.2], [0.2, 0.17], [2.9, 0.17], [3.2, 0.19], [3.34, 0.22], [3.385, 0.27], [3.395, 0.33]],
        plan: [[0, 0.64], [0.012, 0.69], [0.04, 0.722], [0.1, 0.735], [0.2, 0.7375], [2.9, 0.7375], [3.2, 0.733], [3.31, 0.72], [3.36, 0.695], [3.385, 0.65], [3.395, 0.6]],
        shoulder: 0.012, lean: [[0.6, 15], [1.3, 9.5], [3.3, 9]], crown: 0.018, sweep: 0.09, sweepR: 0, rail: 0.06, wy: 0.5,
        zone: { cowl: 0.68, rf: 1.3, rr: 3.352, gb: 3.38, flatRear: true },
        dlo: [[0.8, 1.02], [1.07, 1.84], [1.92, 2.78, 1], [2.84, 3.16, 1]], blackPillar: [[1.02, 1.07], [1.84, 1.92], [2.78, 2.84]], rearPriv: true,
      };
      const K = kit(S, parts, ctx), { f, gl, lit, stop, em } = K, DK = 0x121416;
      // --- 顔: 丸みのある四角いライト(中に輪の光)・車体色のグリルに細い銀の線と H・下に黒い口 ---
      const hl = rrect(0.36, 0.715, 0.69, 0.895, 0.06);
      f("front", hl, 0x191c20, { mirror: true });
      f("front", ring(0.545, 0.805, 0.05, 0.07, 16), 0xeef3f7, { mirror: true, z: 1 });
      f("front", ell(0.545, 0.805, 0.046, 0.046, 12), 0x39414b, { mirror: true, z: 1 });
      f("front", ell(0.535, 0.816, 0.016, 0.016, 6), 0xd9e2ea, { mirror: true, z: 2 });
      f("front", rrect(0.385, 0.765, 0.45, 0.845, 0.014, 2), 0xcfd6dc, { mirror: true, z: 1 }); // 内側の小さな灯り
      f("front", rect(-0.37, 0.848, 0.37, 0.864), 0xdfe3e6, { z: 0 }); // 銀の線
      for (let r = 0; r < 2; r++) for (let k = -5; k <= 5; k++) if (k) f("front", rect(k * 0.058 - 0.017, 0.772 - r * 0.035, k * 0.058 + 0.017, 0.784 - r * 0.035), DK);
      em("front", 0, 0.8, 0.105, 0.105, ctx.EM.honda, { tilt: 0.5 });
      f("front", [[-0.47, 0.56], [0.47, 0.56], [0.41, 0.36], [-0.41, 0.36]], 0x0c0d0e); // 下の口
      f("front", rect(-0.4, 0.42, 0.4, 0.432), 0x2a2d31, { z: 1 });
      f("front", ell(0.6, 0.46, 0.036, 0.036, 8), 0xdfe6ea, { mirror: true }); // フォグ
      lit("front", ring(0.545, 0.805, 0.046, 0.074, 16), 0xfff6e0, 2.6, { mirror: true });
      lit("front", ell(0.545, 0.805, 0.036, 0.036, 8), 0xfff6e0, 3, { mirror: true });
      K.wipers(1.05, 0.06, 0.46);
      // --- 後ろ: たての細いランプ(上が赤・下が白)・真ん中に H・左下に車名 ---
      f("wrapR", rrect(0.652, 0.95, 0.735, 1.27, 0.02, 2), 0xa20f18, {});
      f("wrapR", path([[0.672, 0.975], [0.672, 1.245], [0.716, 1.245], [0.716, 0.975]], 0.012), 0xe8404a, { z: 1 });
      f("wrapR", rrect(0.652, 0.83, 0.735, 0.94, 0.02, 2), 0xdfe3e6, {});
      lit("wrapR", path([[0.672, 0.975], [0.672, 1.245], [0.716, 1.245], [0.716, 0.975]], 0.016), 0xff2a1c, 1.8, {});
      stop("wrapR", rrect(0.66, 0.96, 0.728, 1.26, 0.018, 2));
      stop("rear", rect(-0.13, 1.695, 0.13, 1.71)); // 上の3つ目のランプ
      f("rear", rect(-0.33, 0.862, 0.33, 0.876), 0xdfe3e6);
      em("rear", 0, 0.94, 0.1, 0.1, ctx.EM.honda, { tilt: 0.5 });
      em("rear", -0.44, 0.66, 0.2, 0.05, ctx.cell(200, 50, badge("N-BOX")), { tilt: 0.5 });
      f("rear", rect(0.44, 0.38, 0.6, 0.41), 0xb0101a, { mirror: true }); // 反射板
      f("rear", seg(0.02, 1.13, 0.36, 1.2, 0.016), 0x0b0b0c, { on: "all", z: 1 }); // 後ろのワイパー
      K.plates("y5", 0.49, 0.72);
      // --- 横: ドアの線(後ろは引き戸。レールの溝)・取っ手 ---
      K.vline(1.045, 0.3, 0.97);
      K.vline(1.88, 0.27, 1.62);
      K.vline(2.81, 0.5, 1.62);
      K.hline(2.83, 3.27, 0.905);
      K.handle(1.77, 0.87);
      K.handle(2.0, 0.87);
      K.hline(0.7, 3.3, 0.975, { z: 0 }); // 窓の下のふち
      for (const sd of [1, -1]) mirror(parts.body, parts.trim, K.X(0.93), 1.06, sd * 0.74, sd, { arm: 0.05 });
      K.wheels(ctx.cell(128, 128, wheelArt({ style: "cap", n: 9, slot: true, face: "#c2c7cc", dark: "#3b3f45", hub: 0.2 })));
      interior(parts.trim, { L: S.L, x0: 0.78, x1: 3.3, w: 0.6, floor: 0.6, rows: [[1.38, 2], [2.4, 2]], dash: 0.98, B: K.B }, ctx.rnd);
      const cg = new THREE.ConeGeometry(0.014, 0.12, 6);
      addGeo(parts.trim, cg, M4(K.X(3.0), 1.82, 0, 0, 0, 0.5), { col: rgb(0x101113) });
      cg.dispose();
    },
  });

  // タイヤのまわりの黒いふち(横から見た輪)
  const archTrim = (K, wd = 0.03) => K.S.axle.forEach((xa, i) => {
    const t = i && K.S.tyreR ? K.S.tyreR : K.S.tyre, ra = t.r + (K.S.gap == null ? 0.06 : K.S.gap);
    K.gl("side", ring(xa, t.r, ra - 0.004, ra + wd, 14, 0.12, Math.PI - 0.12), 0x0b0b0c, { z: 1 });
  });

  // トヨタ プリウス(60系・2023年〜): 4600 × 1780 × 1430mm、ホイールベース 2750、トレッド 1560/1570、タイヤ 195/50R19
  def({
    id: "prius", maker: "Toyota", name: "Prius", jp: "トヨタ プリウス", kind: "sedan", plate: "w3", L: 4.6, W: 1.78, H: 1.43, share: 2.6,
    colors: [[0xf0f0ec, null, 3, "プラチナホワイトパールマイカ"], [0x16171a, null, 1.6, "アティチュードブラックマイカ"], [0x8f8d84, null, 1.3, "アッシュ"], [0xa7adb3, null, 1, "シルバーメタリック"], [0x9c1820, null, 0.7, "エモーショナルレッドII"], [0x1c2946, null, 0.6, "ダークブルー"], [0xc39a22, null, 0.4, "マスタード"]],
    make(parts, ctx) {
      const S = {
        L: 4.6, axle: [0.98, 3.73], track: [1.56, 1.57], tyre: { r: 0.339, w: 0.195, rim: 0.25 }, gap: 0.05, flare: [0.012, 0.02],
        top: [[0, 0.6], [0.015, 0.645], [0.06, 0.685], [0.3, 0.76], [0.7, 0.86], [0.95, 0.905], [1.02, 0.925], [1.5, 1.115], [2.0, 1.3], [2.35, 1.385], [2.75, 1.43], [3.2, 1.395], [3.6, 1.3], [4.0, 1.165], [4.3, 1.055], [4.42, 1.035], [4.5, 1.03], [4.535, 1.0], [4.56, 0.9], [4.585, 0.7], [4.6, 0.56]],
        belt: [[0, 0.6], [0.03, 0.655], [0.3, 0.745], [0.8, 0.85], [1.1, 0.9], [1.4, 0.925], [2.2, 0.955], [3.0, 1.0], [3.6, 1.045], [4.1, 1.06], [4.45, 1.03], [4.6, 0.9]],
        bot: [[0, 0.36], [0.02, 0.27], [0.08, 0.2], [0.3, 0.16], [4.2, 0.17], [4.45, 0.24], [4.57, 0.3], [4.6, 0.38]],
        plan: [[0, 0.52], [0.03, 0.66], [0.1, 0.76], [0.25, 0.83], [0.6, 0.875], [1.0, 0.888], [2.3, 0.89], [3.6, 0.885], [4.2, 0.85], [4.45, 0.78], [4.56, 0.68], [4.6, 0.56]],
        shoulder: [[0, 0.02], [1.0, 0.04], [2.3, 0.05], [3.6, 0.085], [4.4, 0.06], [4.6, 0.02]], lean: [[1.0, 30], [2.3, 25], [3.6, 27], [4.3, 32]], crown: 0.025, sweep: 0.22, sweepR: 0.12, rail: 0.06, wy: 0.55,
        zone: { cowl: 1.0, rf: 2.38, rr: 3.62, gb: 4.32 },
        dlo: [[1.18, 1.4], [1.45, 2.42], [2.5, 3.32], [3.36, 3.62, 1]], blackPillar: [[1.4, 1.45], [2.42, 2.5], [3.32, 3.36], [3.62, 3.78]],
      };
      const K = kit(S, parts, ctx), { f, gl, lit, stop, em } = K;
      // --- 顔: 細いライトが外で下へ折れる形(ハンマーヘッド)。下に大きな黒い台形の口 ---
      const blade = [[0.27, 0.642], [0.8, 0.676], [0.86, 0.715], [0.3, 0.672]], hook = [[0.74, 0.56], [0.87, 0.6], [0.86, 0.715], [0.76, 0.672]];
      gl("wrapF", [blade, hook], 0x0b0c0d);
      f("wrapF", [[0.3, 0.652], [0.79, 0.684], [0.82, 0.702], [0.31, 0.664]], 0xf2f6fa, { z: 1 });
      f("wrapF", [[0.775, 0.585], [0.835, 0.605], [0.83, 0.69], [0.785, 0.672]], 0xf2f6fa, { z: 1 });
      lit("wrapF", [[0.3, 0.65], [0.79, 0.682], [0.825, 0.704], [0.31, 0.666]], 0xfff8ea, 2.8);
      lit("wrapF", [[0.775, 0.585], [0.835, 0.605], [0.83, 0.69], [0.785, 0.672]], 0xfff8ea, 2.8);
      gl("front", [[-0.66, 0.56], [0.66, 0.56], [0.52, 0.27], [-0.52, 0.27]], 0x0a0a0b);
      for (let k = 0; k < 4; k++) f("front", rect(-0.6 + k * 0.03, 0.5 - k * 0.058, 0.6 - k * 0.03, 0.512 - k * 0.058), 0x33373c, { z: 1 });
      em("front", 0, 0.625, 0.12, 0.082, ctx.EM.toyota, { tilt: 0.9 });
      K.wipers(0.955, 0.1, 0.6);
      // --- 後ろ: 端から端までの赤い光の線(両端が下へ折れる)・その下に車名の文字 ---
      gl("rear", rect(-0.76, 0.925, 0.76, 1.0), 0x0a0a0b);
      gl("wrapR", [[0.72, 0.8], [0.84, 0.82], [0.84, 1.0], [0.72, 1.0]], 0x0a0a0b);
      f("rear", rect(-0.74, 0.95, 0.74, 0.978), 0xc0141c, { z: 1 });
      f("wrapR", [[0.74, 0.83], [0.815, 0.842], [0.815, 0.978], [0.74, 0.978]], 0xc0141c, { z: 1 });
      lit("rear", rect(-0.74, 0.953, 0.74, 0.975), 0xff2a1c, 1.9);
      lit("wrapR", [[0.745, 0.835], [0.81, 0.846], [0.81, 0.975], [0.745, 0.975]], 0xff2a1c, 1.9);
      stop("wrapR", [[0.74, 0.83], [0.815, 0.842], [0.815, 0.978], [0.74, 0.978]]);
      stop("rear", rect(-0.74, 0.95, -0.4, 0.978), { mirror: true });
      stop("rear", rect(-0.16, 1.26, 0.16, 1.275));
      em("rear", 0, 1.02, 0.1, 0.068, ctx.EM.toyota, { tilt: 0.6, on: "all" });
      em("rear", 0, 0.865, 0.46, 0.05, ctx.cell(400, 44, badge("P R I U S", { w: 600 })), { tilt: 0.7 });
      gl("rear", [[-0.7, 0.5], [0.7, 0.5], [0.62, 0.3], [-0.62, 0.3]], 0x0b0b0c);
      f("rear", rect(0.52, 0.52, 0.7, 0.545), 0xb0101a, { mirror: true });
      K.plates("w3", 0.42, 0.66);
      // --- 横: 黒いタイヤまわり・すその黒い帯・ドアの線 ---
      archTrim(K);
      gl("side", rect(1.36, 0.16, 3.36, 0.275), 0x0b0b0c);
      K.vline(1.44, 0.28, 0.93);
      K.vline(2.46, 0.28, 1.32);
      K.vline(3.34, 0.62, 1.05);
      K.handle(2.28, 0.88);
      for (const sd of [1, -1]) mirror(parts.body, parts.trim, K.X(1.5), 1.0, sd * 0.86, sd, { arm: 0.06 });
      K.wheels(ctx.cell(160, 160, wheelArt({ style: "slant", n: 10, face: "#c5cacf", dark: "#141517", rim: "#1c1d20", hub: 0.2, wd: 0.085 })), { disc: 0x6a6e73 });
      interior(parts.trim, { L: S.L, x0: 1.3, x1: 3.75, w: 0.68, floor: 0.44, rows: [[2.25, 2], [3.12, 2]], dash: 1.78, B: K.B }, ctx.rnd);
      K.fin(3.45);
    },
  });

  // トヨタ アクア(2代目・2021年〜。小型ハッチバック): 4050 × 1695 × 1485mm、ホイールベース 2600、トレッド 1480/1475、タイヤ 185/65R15
  def({
    id: "aqua", maker: "Toyota", name: "Aqua", jp: "トヨタ アクア", kind: "compact", plate: "w5", L: 4.05, W: 1.695, H: 1.485, share: 3,
    colors: [[0xf0f0ec, null, 2.5, "プラチナホワイトパールマイカ"], [0xaab0b6, null, 1.6, "シルバーメタリック"], [0x16171a, null, 1.2, "ブラックマイカ"], [0xcbbfa6, null, 1, "クリアベージュメタリック"], [0x767a66, null, 0.9, "アーバンカーキ"], [0x233252, null, 0.8, "ダークブルーマイカ"], [0x9c1820, null, 0.6, "エモーショナルレッドII"]],
    make(parts, ctx) {
      const S = {
        L: 4.05, axle: [0.855, 3.455], track: [1.48, 1.475], tyre: { r: 0.311, w: 0.185, rim: 0.2 }, gap: 0.055, flare: [0.01, 0.015],
        top: [[0, 0.58], [0.015, 0.64], [0.05, 0.7], [0.3, 0.8], [0.7, 0.9], [0.95, 0.955], [1.0, 0.975], [1.45, 1.25], [1.85, 1.42], [2.3, 1.485], [2.9, 1.465], [3.4, 1.42], [3.62, 1.395], [3.68, 1.37], [3.93, 1.02], [3.99, 0.94], [4.03, 0.75], [4.05, 0.56]],
        belt: [[0, 0.58], [0.03, 0.675], [0.3, 0.785], [0.8, 0.89], [1.1, 0.93], [1.4, 0.945], [2.2, 0.97], [3.0, 1.02], [3.5, 1.07], [3.9, 1.0], [4.05, 0.9]],
        bot: [[0, 0.34], [0.02, 0.26], [0.08, 0.2], [0.3, 0.16], [3.7, 0.17], [3.92, 0.24], [4.02, 0.3], [4.05, 0.38]],
        plan: [[0, 0.5], [0.03, 0.63], [0.1, 0.73], [0.25, 0.79], [0.6, 0.835], [1.0, 0.8475], [3.0, 0.8475], [3.6, 0.83], [3.85, 0.79], [3.98, 0.72], [4.03, 0.64], [4.05, 0.54]],
        shoulder: [[0, 0.02], [1, 0.035], [2.3, 0.045], [3.3, 0.07], [3.9, 0.05], [4.05, 0.02]], lean: [[1, 28], [2, 22], [3.5, 22], [3.9, 26]], crown: 0.025, sweep: 0.18, sweepR: 0.06, rail: 0.06, wy: 0.55,
        zone: { cowl: 0.98, rf: 1.88, rr: 3.66, gb: 3.94 },
        dlo: [[1.14, 1.36], [1.41, 2.25], [2.33, 3.05], [3.1, 3.42, 1]], blackPillar: [[1.36, 1.41], [2.25, 2.33], [3.05, 3.1]], rearPriv: true,
      };
      const K = kit(S, parts, ctx), { f, gl, lit, stop, em } = K;
      // --- 顔: 後ろへ流れる細いライト・下に大きな台形の口 ---
      gl("wrapF", [[0.3, 0.655], [0.62, 0.665], [0.88, 0.735], [0.86, 0.78], [0.5, 0.73], [0.3, 0.695]], 0x101214);
      f("wrapF", [[0.32, 0.683], [0.5, 0.715], [0.84, 0.762], [0.85, 0.75], [0.5, 0.7], [0.32, 0.671]], 0xf2f6fa, { z: 1 });
      f("wrapF", ell(0.6, 0.692, 0.03, 0.022, 8), 0x46505c, { z: 1 });
      f("wrapF", ell(0.7, 0.714, 0.028, 0.02, 8), 0x46505c, { z: 1 });
      lit("wrapF", [[0.32, 0.683], [0.5, 0.715], [0.84, 0.762], [0.85, 0.748], [0.5, 0.698], [0.32, 0.669]], 0xfff8ea, 2.6);
      lit("wrapF", ell(0.6, 0.692, 0.028, 0.02, 8), 0xfff8ea, 3);
      gl("front", [[-0.5, 0.6], [0.5, 0.6], [0.6, 0.29], [-0.6, 0.29]], 0x0a0a0b);
      for (let k = 0; k < 4; k++) f("front", rect(-0.5 - k * 0.025, 0.535 - k * 0.062, 0.5 + k * 0.025, 0.547 - k * 0.062), 0x30343a, { z: 1 });
      f("front", ell(0.7, 0.36, 0.036, 0.03, 8), 0xdfe6ea, { mirror: true });
      em("front", 0, 0.64, 0.115, 0.078, ctx.EM.toyota, { tilt: 0.9 });
      K.wipers(0.99, 0.08, 0.56);
      // --- 後ろ: 左右のランプを、黒い帯がつなぐ ---
      gl("rear", rect(-0.62, 0.925, 0.62, 1.0), 0x0a0a0b);
      gl("wrapR", [[0.5, 0.9], [0.9, 0.93], [0.9, 1.04], [0.5, 1.0]], 0x0a0a0b);
      f("wrapR", [[0.52, 0.925], [0.88, 0.95], [0.88, 1.02], [0.52, 0.985]], 0xb5121a, { z: 1 });
      f("wrapR", [[0.54, 0.935], [0.7, 0.946], [0.7, 0.96], [0.54, 0.95]], 0xe8eaec, { z: 2 });
      lit("wrapR", [[0.54, 0.965], [0.87, 0.992], [0.87, 1.012], [0.54, 0.98]], 0xff2a1c, 1.9);
      lit("wrapR", [[0.84, 0.955], [0.875, 0.958], [0.875, 1.012], [0.84, 1.008]], 0xff2a1c, 1.9);
      stop("wrapR", [[0.52, 0.955], [0.88, 0.98], [0.88, 1.02], [0.52, 0.985]]);
      stop("rear", rect(-0.15, 1.345, 0.15, 1.36));
      em("rear", 0, 0.962, 0.1, 0.068, ctx.EM.toyota, { tilt: 0.7, eps: 0.012 });
      em("rear", -0.5, 0.8, 0.2, 0.05, ctx.cell(200, 50, badge("AQUA")), { tilt: 0.6 });
      gl("rear", [[-0.62, 0.46], [0.62, 0.46], [0.56, 0.3], [-0.56, 0.3]], 0x0b0b0c);
      f("rear", rect(0.5, 0.48, 0.66, 0.505), 0xb0101a, { mirror: true });
      f("rear", seg(0.02, 1.08, 0.34, 1.13, 0.016), 0x0b0b0c, { on: "all", z: 1 });
      K.plates("w5", 0.42, 0.7);
      K.vline(1.4, 0.28, 0.94);
      K.vline(2.29, 0.28, 1.36);
      K.vline(3.07, 0.6, 1.04);
      K.handle(2.12, 0.89);
      K.handle(2.95, 0.93);
      for (const sd of [1, -1]) mirror(parts.body, parts.trim, K.X(1.44), 1.0, sd * 0.825, sd, { arm: 0.06 });
      K.wheels(ctx.cell(128, 128, wheelArt({ style: "cap", n: 7, slot: true, face: "#bcc1c6", dark: "#2c2f34", hub: 0.22 })));
      interior(parts.trim, { L: S.L, x0: 1.2, x1: 3.62, w: 0.64, floor: 0.47, rows: [[2.0, 2], [2.88, 2]], dash: 1.55, B: K.B }, ctx.rnd);
      K.fin(3.4);
    },
  });

  // トヨタ アルファード(40系・2023年〜。大きなミニバン): 4995 × 1850 × 1935mm、ホイールベース 3000、トレッド 1600、タイヤ 225/60R18
  def({
    id: "alphard", maker: "Toyota", name: "Alphard", jp: "トヨタ アルファード", kind: "minivan", plate: "w3", L: 4.995, W: 1.85, H: 1.935, share: 2,
    colors: [[0xf0f0ec, null, 3, "プラチナホワイトパールマイカ"], [0x101113, null, 2.4, "ブラック"], [0x8a7a62, null, 0.4, "プレシャスレオブロンド"]],
    make(parts, ctx) {
      const S = {
        L: 4.995, axle: [0.975, 3.975], track: [1.6, 1.6], tyre: { r: 0.364, w: 0.225, rim: 0.245 }, gap: 0.055,
        top: [[0, 0.66], [0.015, 0.8], [0.05, 0.98], [0.1, 1.06], [0.2, 1.1], [0.5, 1.18], [0.8, 1.245], [0.86, 1.27], [1.3, 1.6], [1.72, 1.85], [1.9, 1.9], [2.4, 1.935], [3.6, 1.93], [4.6, 1.91], [4.88, 1.89], [4.92, 1.84], [4.972, 1.22], [4.984, 1.05], [4.99, 0.75], [4.995, 0.58]],
        belt: [[0, 0.66], [0.04, 0.95], [0.12, 1.04], [0.5, 1.13], [0.86, 1.2], [1.2, 1.19], [2.6, 1.2], [3.8, 1.24], [4.5, 1.3], [4.9, 1.25], [4.995, 1.05]],
        bot: [[0, 0.3], [0.015, 0.24], [0.06, 0.2], [0.3, 0.17], [4.5, 0.18], [4.85, 0.24], [4.98, 0.3], [4.995, 0.36]],
        plan: [[0, 0.74], [0.015, 0.82], [0.05, 0.87], [0.12, 0.9], [0.3, 0.92], [0.8, 0.925], [4.3, 0.925], [4.7, 0.91], [4.9, 0.87], [4.97, 0.82], [4.995, 0.74]],
        shoulder: 0.03, lean: [[0.8, 22], [1.8, 13], [4.9, 12]], crown: 0.02, sweep: 0.2, sweepR: 0, rail: 0.065, wy: 0.5,
        zone: { cowl: 0.84, rf: 1.78, rr: 4.92, gb: 4.974, flatRear: true },
        dlo: [[1.0, 1.28], [1.34, 2.2], [2.34, 3.45, 1], [3.55, 4.55, 1]], blackPillar: [[1.28, 1.34], [2.2, 2.34], [3.45, 3.55], [4.55, 4.78]], rearPriv: true,
      };
      const K = kit(S, parts, ctx), { f, gl, lit, stop, em } = K, CH = 0xd9dde1;
      // --- 顔: 前いっぱいの大きなグリル(うろこのような銀の粒)・上に細いライト、その下に四角いライト ---
      gl("front", [[-0.6, 1.0], [0.6, 1.0], [0.7, 0.72], [0.56, 0.36], [-0.56, 0.36], [-0.7, 0.72]], 0x0a0a0b);
      for (let r = 0; r < 8; r++) {
        const y = 0.94 - r * 0.073, hw = r < 3 ? 0.55 + r * 0.035 : 0.66 - (r - 3) * 0.028, n = Math.round(hw / 0.058);
        for (let k = -n; k <= n; k++) f("front", rect(k * 0.058 - 0.021 + (r % 2 ? 0.029 : 0), y - 0.013, k * 0.058 + 0.021 + (r % 2 ? 0.029 : 0), y + 0.013), CH, { z: 1 });
      }
      f("front", path([[-0.6, 1.005], [0.6, 1.005]], 0.016), CH, { z: 1 });
      gl("wrapF", [[0.56, 0.99], [0.98, 1.03], [1.0, 1.085], [0.56, 1.045]], 0x0c0d0e);
      f("wrapF", [[0.58, 1.012], [0.97, 1.05], [0.975, 1.07], [0.58, 1.032]], 0xf2f6fa, { z: 1 });
      gl("wrapF", [[0.7, 0.8], [0.93, 0.82], [0.95, 0.97], [0.7, 0.95]], 0x0c0d0e);
      for (let k = 0; k < 3; k++) f("wrapF", rrect(0.715 + k * 0.073, 0.84, 0.775 + k * 0.073, 0.93, 0.012, 2), 0xcfd8df, { z: 1 });
      lit("wrapF", [[0.58, 1.012], [0.97, 1.05], [0.975, 1.07], [0.58, 1.032]], 0xfff8ea, 2.6);
      for (let k = 0; k < 3; k++) lit("wrapF", rrect(0.72 + k * 0.073, 0.85, 0.77 + k * 0.073, 0.92, 0.012, 2), 0xfff8ea, 3);
      f("wrapF", path([[0.66, 0.62], [0.9, 0.66], [0.93, 0.44], [0.7, 0.4]], 0.02), CH, { z: 0 });
      em("front", 0, 0.965, 0.13, 0.088, ctx.EM.toyota, { tilt: 0.3, eps: 0.014 });
      K.wipers(1.3, 0.1, 0.62);
      // --- 後ろ: 外側でたてに長く、内へ3本の光が伸びるランプ・銀の帯に車名 ---
      gl("wrapR", [[0.7, 0.95], [0.92, 0.98], [0.92, 1.5], [0.7, 1.46]], 0x0b0b0c);
      f("wrapR", [[0.725, 0.98], [0.9, 1.0], [0.9, 1.47], [0.725, 1.44]], 0xa50f18, { z: 1 });
      gl("rear", rect(-0.74, 1.2, 0.74, 1.42), 0x0b0b0c);
      for (let k = 0; k < 3; k++) {
        const y = 1.245 + k * 0.062, bar = [[0.28 + k * 0.05, y], [0.74, y + 0.012], [0.74, y + 0.042], [0.28 + k * 0.05, y + 0.03]];
        f("rear", bar, 0xc5141c, { mirror: true, z: 1 });
        lit("rear", bar, 0xff2a1c, 1.9, { mirror: true });
      }
      lit("wrapR", [[0.74, 1.0], [0.89, 1.02], [0.89, 1.46], [0.74, 1.43]], 0xff2a1c, 1.6);
      stop("wrapR", [[0.725, 0.98], [0.9, 1.0], [0.9, 1.47], [0.725, 1.44]]);
      stop("rear", rect(-0.2, 1.845, 0.2, 1.862));
      f("rear", rect(-0.5, 1.13, 0.5, 1.185), CH, { z: 1 });
      em("rear", 0, 1.158, 0.44, 0.045, ctx.cell(400, 44, badge("A L P H A R D", { fill: "#2a2d31", stroke: null, w: 700 })), { tilt: 0.5, eps: 0.014 });
      em("rear", 0, 1.31, 0.12, 0.082, ctx.EM.toyota, { tilt: 0.5, eps: 0.016 });
      f("rear", rect(0.56, 0.46, 0.74, 0.49), 0xb0101a, { mirror: true });
      f("rear", path([[-0.7, 0.36], [0.7, 0.36]], 0.02), CH);
      K.plates("w3", 0.52, 0.86);
      // --- 横: ドアの線(後ろは引き戸)・銀の取っ手・窓の下の銀のふち・すその銀の線 ---
      K.vline(1.31, 0.28, 1.19);
      K.vline(2.27, 0.28, 1.8);
      K.vline(3.5, 0.5, 1.8);
      K.hline(3.52, 4.6, 1.165);
      K.handle(2.1, 1.08, { hex: CH });
      K.handle(2.45, 1.08, { hex: CH });
      f("side", rect(1.0, 1.185, 4.55, 1.2), CH);
      f("side", rect(1.45, 0.25, 3.5, 0.275), CH);
      f("side", [[2.2, 1.22], [2.34, 1.22], [2.3, 1.62], [2.24, 1.62]], 0x8d9399, { z: 1 }); // 柱の銀の飾り
      for (const sd of [1, -1]) mirror(parts.body, parts.trim, K.X(1.33), 1.3, sd * 0.905, sd, { arm: 0.06, sy: 0.15, sz: 0.22 });
      K.wheels(ctx.cell(160, 160, wheelArt({ style: "twin", n: 10, face: "#cfd3d7", dark: "#17181a", rim: "#b9bec3", hub: 0.2, gap: 0.085 })));
      interior(parts.trim, { L: S.L, x0: 1.05, x1: 4.85, w: 0.76, floor: 0.82, rows: [[1.8, 2], [2.9, 2], [3.9, 3]], dash: 1.34, B: K.B }, ctx.rnd);
      K.fin(4.6);
    },
  });

  // トヨタ JPN TAXI(NTP10・2017年〜。背の高いタクシー専用車): 4400 × 1695 × 1750mm、ホイールベース 2750、タイヤ 185/60R15
  def({
    id: "jpntaxi", maker: "Toyota", name: "JPN TAXI", jp: "トヨタ ジャパンタクシー", kind: "taxi", plate: "g5", L: 4.4, W: 1.695, H: 1.75, share: 1,
    colors: [[0x172038, null, 4, "深藍(こいあい)"], [0x101113, null, 1.5, "ブラック"], [0xf2f2ee, null, 0.5, "スーパーホワイトII"]],
    make(parts, ctx) {
      const S = {
        L: 4.4, axle: [0.855, 3.605], track: [1.465, 1.47], tyre: { r: 0.3015, w: 0.185, rim: 0.2 }, gap: 0.055,
        top: [[0, 0.6], [0.012, 0.72], [0.04, 0.86], [0.09, 0.925], [0.3, 0.975], [0.7, 1.04], [0.93, 1.075], [0.98, 1.1], [1.3, 1.42], [1.58, 1.66], [1.75, 1.72], [2.2, 1.75], [3.5, 1.745], [4.05, 1.725], [4.18, 1.7], [4.22, 1.66], [4.355, 1.13], [4.38, 0.98], [4.393, 0.74], [4.4, 0.58]],
        belt: [[0, 0.6], [0.03, 0.84], [0.1, 0.9], [0.5, 0.97], [0.95, 1.03], [1.3, 1.04], [3.6, 1.05], [4.2, 1.06], [4.4, 0.95]],
        bot: [[0, 0.32], [0.015, 0.26], [0.06, 0.21], [0.3, 0.17], [3.95, 0.18], [4.25, 0.24], [4.38, 0.3], [4.4, 0.36]],
        plan: [[0, 0.62], [0.015, 0.7], [0.05, 0.76], [0.12, 0.8], [0.3, 0.835], [0.8, 0.8475], [3.9, 0.8475], [4.2, 0.83], [4.33, 0.79], [4.385, 0.73], [4.4, 0.64]],
        shoulder: 0.02, lean: [[0.9, 20], [1.7, 12], [4.3, 11]], crown: 0.02, sweep: 0.14, sweepR: 0.012, rail: 0.065, wy: 0.5,
        zone: { cowl: 0.96, rf: 1.62, rr: 4.2, gb: 4.36 },
        dlo: [[1.08, 1.3], [1.36, 2.2], [2.3, 3.25, 1], [3.33, 3.95, 1]], blackPillar: [[1.3, 1.36], [2.2, 2.3], [3.25, 3.33]], rearPriv: true,
      };
      const K = kit(S, parts, ctx), { f, gl, lit, stop, em } = K, CH = 0xd9dde1, T3 = THREE;
      // --- 顔: 立った台形の銀のグリル(横の桟)・角の丸い四角いライト ---
      gl("front", [[-0.4, 0.92], [0.4, 0.92], [0.46, 0.62], [-0.46, 0.62]], 0x0c0d0e);
      for (let k = 0; k < 5; k++) f("front", rect(-0.39 - k * 0.012, 0.865 - k * 0.055, 0.39 + k * 0.012, 0.888 - k * 0.055), CH, { z: 1 });
      f("front", path([[-0.4, 0.925], [0.4, 0.925], [0.465, 0.615], [-0.465, 0.615], [-0.4, 0.925]], 0.018), CH, { z: 1 });
      em("front", 0, 0.8, 0.13, 0.088, ctx.EM.toyota, { tilt: 0.4, eps: 0.016 });
      gl("wrapF", rrect(0.5, 0.75, 0.84, 0.925, 0.04), 0x15171a);
      f("wrapF", ell(0.62, 0.84, 0.062, 0.062, 12), 0xdfe6ea, { z: 1 });
      f("wrapF", ell(0.62, 0.84, 0.04, 0.04, 10), 0x4a545f, { z: 2 });
      f("wrapF", rrect(0.71, 0.79, 0.81, 0.89, 0.02, 2), 0xe8a23a, { z: 1 });
      lit("wrapF", ell(0.62, 0.84, 0.058, 0.058, 12), 0xfff6e0, 2.8);
      gl("front", [[-0.52, 0.5], [0.52, 0.5], [0.46, 0.33], [-0.46, 0.33]], 0x0b0b0c);
      f("front", ell(0.62, 0.42, 0.04, 0.04, 8), 0xdfe6ea, { mirror: true });
      K.wipers(1.12, 0.08, 0.55);
      // 空車の表示(夜は赤く光る。助手席の前)
      lit("front", rect(-0.56, 1.15, -0.4, 1.2), 0xff3a20, 1.6, { depth: 2 });
      // --- 後ろ: たての細長いランプ ---
      gl("wrapR", rrect(0.735, 0.92, 0.85, 1.5, 0.03, 2), 0x0b0b0c);
      f("wrapR", rrect(0.75, 1.1, 0.835, 1.48, 0.025, 2), 0xa50f18, { z: 1 });
      f("wrapR", rrect(0.75, 1.0, 0.835, 1.09, 0.02, 2), 0xe8a23a, { z: 1 });
      f("wrapR", rrect(0.75, 0.935, 0.835, 0.99, 0.02, 2), 0xe2e6e9, { z: 1 });
      lit("wrapR", path([[0.77, 1.12], [0.77, 1.46], [0.815, 1.46], [0.815, 1.12]], 0.016), 0xff2a1c, 1.9);
      stop("wrapR", rrect(0.755, 1.11, 0.83, 1.47, 0.02, 2));
      stop("rear", rect(-0.14, 1.675, 0.14, 1.69));
      em("rear", 0, 1.03, 0.11, 0.075, ctx.EM.toyota, { tilt: 0.6 });
      em("rear", -0.5, 0.86, 0.26, 0.05, ctx.cell(260, 50, badge("JPN TAXI")), { tilt: 0.6 });
      f("rear", rect(-0.3, 0.94, 0.3, 0.955), CH);
      f("rear", rect(0.5, 0.42, 0.68, 0.45), 0xb0101a, { mirror: true });
      f("rear", seg(0.02, 1.2, 0.34, 1.26, 0.016), 0x0b0b0c, { on: "all", z: 1 });
      K.plates("g5", 0.415, 0.78);
      // --- 横: ドアの線(左の後ろは引き戸)・取っ手 ---
      K.vline(1.33, 0.28, 1.03);
      K.vline(2.25, 0.28, 1.62);
      K.vline(3.29, 0.55, 1.62);
      K.hline(3.3, 4.1, 1.0, { side: -1 });
      K.handle(2.1, 0.93, { hex: CH });
      K.handle(2.42, 0.93, { hex: CH });
      f("side", rect(1.05, 1.04, 3.95, 1.055), CH);
      // フェンダーミラー(ボンネットの上の、足のついた鏡。タクシーの目印)
      for (const sd of [1, -1]) {
        addGeo(parts.trim, box(0.025, 0.16, 0.025), M4(K.X(0.5), 1.06, sd * 0.73), { col: rgb(0x0c0d0e) });
        mirror(parts.body, parts.trim, K.X(0.5), 1.16, sd * 0.7, sd, { black: true, sx: 0.07, sy: 0.1, sz: 0.15, arm: 0.01 });
      }
      // 屋根の行灯(あんどん): 白い小さな箱に「TAXI」。夜は中から光る
      const lx = K.X(1.95), ly = K.B.top(1.95) + 0.085, cap = new T3.CapsuleGeometry(0.07, 0.2, 4, 10), tx = ctx.cell(160, 64, (c, w, h) => label(c, "TAXI", w / 2, h * 0.54, h * 0.72, { w: 900, fill: "#1b2a4a" }));
      addGeo(parts.trim, cap, M4(lx, ly, 0, Math.PI / 2, 0, 0, 0.85, 1, 1), { col: rgb(0xf4f1e4) });
      addGeo(parts.lamp, cap, M4(lx, ly, 0, Math.PI / 2, 0, 0, 0.87, 1.01, 1.02), { col: rgb(0xfff2c8, 1.7) });
      cap.dispose();
      addGeo(parts.trim, box(0.05, 0.03, 0.2), M4(lx, ly - 0.075, 0), { col: rgb(0x101113) });
      for (const s of [1, -1]) quadAt(parts.trim, [lx + s * 0.068, ly, 0], [s, 0, 0], 0.26, 0.105, tx);
      K.wheels(ctx.cell(128, 128, wheelArt({ style: "cap", n: 10, slot: true, face: "#c4c9ce", dark: "#3b3f45", hub: 0.24 })));
      interior(parts.trim, { L: S.L, x0: 1.1, x1: 4.2, w: 0.64, floor: 0.66, rows: [[1.9, 2], [3.0, 2]], dash: 1.45, B: K.B, shirt: 0xeeeeea, cap: 0x23252a }, ctx.rnd);
    },
  });

  // トヨタ ハイエース(200系・バン・標準ボディ): 4695 × 1695 × 1980mm、ホイールベース 2570、トレッド 1470/1465、タイヤ 195/80R15
  def({
    id: "hiace", maker: "Toyota", name: "HiAce", jp: "トヨタ ハイエース", kind: "van", plate: "w4", L: 4.695, W: 1.695, H: 1.98, share: 1,
    colors: [[0xf4f4f1, null, 4, "ホワイト"], [0xb6babe, null, 1.6, "シルバーマイカメタリック"], [0x17181a, null, 0.9, "ブラックマイカ"], [0xecebe4, null, 0.8, "ホワイトパールクリスタルシャイン"], [0x53565b, null, 0.3, "グレーメタリック"]],
    make(parts, ctx) {
      const S = {
        L: 4.695, axle: [0.97, 3.54], track: [1.47, 1.465], tyre: { r: 0.3465, w: 0.195, rim: 0.205 }, gap: 0.06,
        top: [[0, 0.58], [0.012, 0.7], [0.04, 0.84], [0.1, 0.93], [0.25, 1.02], [0.4, 1.1], [0.45, 1.13], [0.75, 1.56], [0.98, 1.87], [1.1, 1.94], [1.5, 1.975], [2.5, 1.98], [4.4, 1.975], [4.62, 1.96], [4.655, 1.9], [4.682, 1.2], [4.688, 1.0], [4.692, 0.7], [4.695, 0.55]],
        belt: [[0, 0.58], [0.03, 0.82], [0.1, 0.9], [0.25, 0.99], [0.45, 1.07], [0.8, 1.1], [4.5, 1.1], [4.695, 1.05]],
        bot: [[0, 0.34], [0.015, 0.28], [0.06, 0.24], [0.3, 0.2], [4.3, 0.2], [4.6, 0.26], [4.68, 0.3], [4.695, 0.36]],
        plan: [[0, 0.7], [0.012, 0.76], [0.04, 0.805], [0.1, 0.835], [0.2, 0.8475], [4.4, 0.8475], [4.58, 0.838], [4.65, 0.815], [4.685, 0.77], [4.695, 0.7]],
        shoulder: 0.012, lean: [[0.4, 18], [1.0, 9], [4.6, 8]], crown: 0.02, sweep: 0.12, sweepR: 0, rail: 0.07, wy: 0.5,
        zone: { cowl: 0.43, rf: 1.02, rr: 4.655, gb: 4.683, flatRear: true },
        dlo: [[0.56, 0.74], [0.8, 1.72], [1.86, 3.0, 1], [3.12, 4.4, 1]], blackPillar: [[0.74, 0.8], [1.72, 1.86], [3.0, 3.12]], rearPriv: true,
      };
      const K = kit(S, parts, ctx), { f, gl, lit, stop, em } = K, CH = 0xd4d8dc;
      // --- 顔: 大きな台形の銀のグリル・大きなつり目のライト ---
      gl("front", [[-0.42, 0.93], [0.42, 0.93], [0.36, 0.66], [-0.36, 0.66]], 0x0e0f10);
      for (let k = 0; k < 4; k++) f("front", rect(-0.4 + k * 0.012, 0.875 - k * 0.06, 0.4 - k * 0.012, 0.9 - k * 0.06), CH, { z: 1 });
      f("front", path([[-0.425, 0.935], [0.425, 0.935], [0.365, 0.655], [-0.365, 0.655], [-0.425, 0.935]], 0.02), CH, { z: 1 });
      em("front", 0, 0.8, 0.14, 0.095, ctx.EM.toyota, { tilt: 0.5, eps: 0.016 });
      gl("wrapF", [[0.45, 0.7], [0.88, 0.76], [0.9, 0.95], [0.47, 0.94]], 0x15171a);
      f("wrapF", ell(0.58, 0.83, 0.07, 0.075, 12), 0xdfe6ea, { z: 1 });
      f("wrapF", ell(0.58, 0.83, 0.045, 0.05, 10), 0x4a545f, { z: 2 });
      f("wrapF", [[0.68, 0.76], [0.86, 0.785], [0.875, 0.92], [0.68, 0.91]], 0xcfd6dc, { z: 1 });
      f("wrapF", [[0.78, 0.775], [0.86, 0.787], [0.87, 0.85], [0.78, 0.84]], 0xe8a23a, { z: 2 });
      lit("wrapF", ell(0.58, 0.83, 0.066, 0.07, 12), 0xfff6e0, 2.8);
      gl("front", [[-0.56, 0.5], [0.56, 0.5], [0.52, 0.36], [-0.52, 0.36]], 0x0b0b0c);
      K.wipers(1.17, 0.1, 0.56);
      // --- 後ろ: 角にたてのランプ(赤・橙・白)・大きな後ろのとびら ---
      gl("wrapR", rrect(0.755, 0.78, 0.865, 1.2, 0.02, 2), 0x0b0b0c);
      f("wrapR", rect(0.77, 1.0, 0.85, 1.185), 0xa50f18, { z: 1 });
      f("wrapR", rect(0.77, 0.895, 0.85, 0.99), 0xe8a23a, { z: 1 });
      f("wrapR", rect(0.77, 0.795, 0.85, 0.885), 0xe2e6e9, { z: 1 });
      lit("wrapR", rect(0.78, 1.015, 0.84, 1.17), 0xff2a1c, 1.7);
      stop("wrapR", rect(0.77, 1.0, 0.85, 1.185));
      stop("rear", rect(-0.15, 1.905, 0.15, 1.92));
      em("rear", 0, 1.02, 0.12, 0.082, ctx.EM.toyota, { tilt: 0.3 });
      em("rear", -0.52, 0.8, 0.22, 0.05, ctx.cell(220, 50, badge("HIACE")), { tilt: 0.3 });
      f("rear", rect(-0.3, 0.72, 0.3, 0.745), CH);
      f("rear", rect(-0.006, 0.4, 0.006, 1.15), 0x0a0a0b);
      f("rear", seg(0.02, 1.3, 0.38, 1.36, 0.016), 0x0b0b0c, { on: "all", z: 1 });
      gl("rear", rect(-0.78, 0.33, 0.78, 0.47), 0x16181b);
      K.plates("w4", 0.43, 0.6);
      // --- 横: ドアの線(左だけ引き戸。後ろへレールの溝)・取っ手 ---
      K.vline(0.78, 0.3, 1.1);
      K.vline(1.79, 0.3, 1.85);
      K.vline(3.06, 0.3, 1.85, { side: -1 });
      K.hline(3.06, 4.45, 1.06, { side: -1 });
      K.hline(0.5, 4.6, 0.62);
      K.handle(1.62, 0.98, { hex: 0x101113 });
      K.handle(2.0, 0.98, { hex: 0x101113, side: -1 });
      for (const sd of [1, -1]) mirror(parts.body, parts.trim, K.X(0.74), 1.24, sd * 0.84, sd, { black: true, arm: 0.06, sy: 0.2, sz: 0.2, sx: 0.1 });
      K.wheels(ctx.cell(128, 128, wheelArt({ style: "steel", n: 8, face: "#b3b8bd", dark: "#1c1d20", rim: "#b3b8bd", hub: 0.3, hubCol: "#17181a", hole: 0.075, holeL: 0.075, nuts: 6 })));
      interior(parts.trim, { L: S.L, x0: 0.6, x1: 4.6, w: 0.7, floor: 0.9, rows: [[1.3, 2], [2.4, 3]], dash: 0.8, B: K.B }, ctx.rnd);
    },
  });

  // ---- トラック用の部品(運転席は断面をつないで作り、荷台や箱・車台は四角い部品で作る) ----
  // 四角い部品。xf0〜xf1(前からの距離)・y0〜y1・z0〜z1
  const blk = (K, buf, xf0, xf1, y0, y1, z0, z1, o) => addGeo(buf, box(Math.abs(xf1 - xf0), y1 - y0, z1 - z0), M4(K.X((xf0 + xf1) / 2), (y0 + y1) / 2, (z0 + z1) / 2), o);
  // 後ろのランプ(赤・橙・白を横に並べた四角)。zc = 真ん中の位置(左右に付ける)
  function truckTail(K, xf, y, zc, wd = 0.26) {
    const { trim, lamp, brake } = K.parts, x = K.X(xf);
    for (const sd of [1, -1]) {
      addGeo(trim, box(0.04, 0.11, wd), M4(x + 0.01, y, sd * zc), { col: rgb(0x0e0f10) });
      addGeo(trim, box(0.02, 0.085, wd * 0.42), M4(x - 0.012, y, sd * (zc + wd * 0.26)), { col: rgb(0xa50f18) });
      addGeo(trim, box(0.02, 0.085, wd * 0.26), M4(x - 0.012, y, sd * (zc - wd * 0.1)), { col: rgb(0xe8a23a) });
      addGeo(trim, box(0.02, 0.085, wd * 0.22), M4(x - 0.012, y, sd * (zc - wd * 0.36)), { col: rgb(0xe2e6e9) });
      addGeo(lamp, box(0.02, 0.07, wd * 0.36), M4(x - 0.016, y, sd * (zc + wd * 0.26)), { col: rgb(0xff2a1c, 1.7) });
      addGeo(brake, box(0.02, 0.085, wd * 0.42), M4(x - 0.02, y, sd * (zc + wd * 0.26)), { col: rgb(0xff2a18, 3) });
    }
  }
  // 車台(はしご形の骨組み)・後ろの車軸・泥よけ
  function chassis(K, xf0, xf1, y, o = {}) {
    const { trim } = K.parts, S = K.S, dk = { col: rgb(0x141516) }, t = S.tyreR || S.tyre;
    for (const sd of [1, -1]) blk(K, trim, xf0, xf1, y - 0.07, y + 0.07, sd * 0.36 - 0.04, sd * 0.36 + 0.04, dk);
    for (let x = xf0 + 0.3; x < xf1; x += 0.7) blk(K, trim, x - 0.03, x + 0.03, y - 0.05, y + 0.05, -0.36, 0.36, dk);
    blk(K, trim, S.axle[1] - 0.06, S.axle[1] + 0.06, t.r - 0.06, t.r + 0.06, -S.track[1] / 2, S.track[1] / 2, dk);
    const sph = new THREE.SphereGeometry(0.15, 8, 6);
    addGeo(trim, sph, M4(K.X(S.axle[1]), t.r, 0), dk);
    sph.dispose();
    for (const sd of [1, -1]) {
      const z = sd * (S.track[1] / 2 + (o.dual ? -0.06 : 0));
      blk(K, trim, S.axle[1] + t.r + 0.1, S.axle[1] + t.r + 0.12, t.r * 0.5, t.r * 2 + 0.02, z - (o.flap || 0.14), z + (o.flap || 0.14), { col: rgb(0x0c0c0d) }); // 泥よけ
      blk(K, trim, S.axle[1] - t.r - 0.08, S.axle[1] + t.r + 0.12, t.r * 2 + 0.04, t.r * 2 + 0.06, z - (o.flap || 0.14), z + (o.flap || 0.14), { col: rgb(0x101112) }); // タイヤの上の覆い
    }
  }

  // ダイハツ ハイゼット トラック(S500P・軽トラック): 3395 × 1475 × 1780mm、ホイールベース 1900、トレッド 1305/1300、タイヤ 145/80R12
  def({
    id: "hijet", maker: "Daihatsu", name: "Hijet Truck", jp: "ダイハツ ハイゼット トラック", kind: "ktruck", plate: "y4", L: 3.395, W: 1.475, H: 1.78, share: 1,
    colors: [[0xf3f3ef, null, 5, "ホワイト"], [0xb4b8bc, null, 1, "ブライトシルバーメタリック"], [0x6d7156, null, 0.4, "オフビートカーキメタリック"], [0xa8c7c0, null, 0.3, "アイスグリーン"]],
    make(parts, ctx) {
      const S = {
        L: 3.395, len: 1.27, axle: [0.705, 2.605], track: [1.305, 1.3], tyre: { r: 0.2685, w: 0.145, rim: 0.165 }, gap: 0.05,
        top: [[0, 0.6], [0.008, 0.72], [0.02, 0.86], [0.04, 0.95], [0.06, 0.99], [0.4, 1.68], [0.5, 1.75], [0.75, 1.78], [1.2, 1.775], [1.27, 1.77]],
        belt: [[0, 0.6], [0.015, 0.84], [0.04, 0.93], [0.07, 0.97], [0.3, 1.0], [1.27, 1.0]],
        bot: [[0, 0.36], [0.01, 0.33], [0.05, 0.31], [1.27, 0.31]],
        plan: [[0, 0.66], [0.01, 0.7], [0.035, 0.725], [0.08, 0.7375], [1.27, 0.7375]],
        shoulder: 0.012, lean: [[0, 14], [0.5, 8], [1.27, 7]], crown: 0.02, sweep: 0.07, sweepR: 0, rail: 0.06, wy: 0.5,
        zone: { cowl: 0.06, rf: 0.5, rr: 9, gb: 9.1 },
        dlo: [[0.2, 0.42], [0.47, 1.12]], blackPillar: [[0.42, 0.47]],
      };
      const K = kit(S, parts, ctx), { f, gl, lit, em } = K, { body, trim } = parts;
      // --- 顔: 四角いライトの間に黒い板とエンブレム ---
      gl("front", rect(-0.43, 0.715, 0.43, 0.87), 0x101113);
      em("front", 0, 0.79, 0.13, 0.088, ctx.EM.daihatsu, { tilt: 0.2, eps: 0.014 });
      gl("front", rrect(0.445, 0.705, 0.705, 0.875, 0.03), 0x17191c, { mirror: true });
      f("front", rrect(0.46, 0.72, 0.62, 0.86, 0.02, 2), 0xdfe6ea, { mirror: true, z: 1 });
      f("front", ell(0.54, 0.79, 0.045, 0.05, 10), 0x4a545f, { mirror: true, z: 2 });
      f("front", rrect(0.63, 0.72, 0.69, 0.86, 0.015, 2), 0xe8a23a, { mirror: true, z: 1 });
      lit("front", rrect(0.47, 0.73, 0.61, 0.85, 0.02, 2), 0xfff6e0, 2.6, { mirror: true });
      f("front", rect(-0.32, 0.44, 0.32, 0.51), 0x0c0d0e);
      K.wipers(1.03, 0.06, 0.46);
      f("rear", rect(-0.5, 1.08, 0.5, 1.52), 0x1a222b, { depth: 9 }); // 運転席の後ろの窓
      // --- 横: ドアの線・取っ手・大きな黒いミラー ---
      K.vline(0.2, 0.36, 0.97);
      K.vline(1.15, 0.36, 1.72);
      K.handle(1.03, 0.9, { hex: 0x101113 });
      for (const sd of [1, -1]) mirror(body, trim, K.X(0.27), 1.2, sd * 0.74, sd, { black: true, arm: 0.06, sy: 0.19, sz: 0.14, sx: 0.08 });
      // --- 荷台: 床・左右と後ろのあおり(板)・運転席の後ろの枠 ---
      const bc = { slot: 0 }, dk = { col: rgb(0x141516) };
      blk(K, body, 1.3, 3.37, 0.6, 0.665, -0.72, 0.72, bc);
      for (const sd of [1, -1]) {
        blk(K, body, 1.31, 3.36, 0.665, 0.95, sd * 0.72 - 0.018, sd * 0.72 + 0.018, bc);
        for (const y of [0.74, 0.86]) blk(K, trim, 1.33, 3.34, y - 0.006, y + 0.006, sd * 0.74 - 0.002, sd * 0.74 + 0.002, { col: rgb(0x9a9ea2) });
        for (const x of [1.36, 2.33, 3.3]) blk(K, trim, x - 0.03, x + 0.03, 0.62, 0.7, sd * 0.745 - 0.01, sd * 0.745 + 0.01, dk); // 留め金
      }
      blk(K, body, 3.355, 3.39, 0.665, 0.95, -0.72, 0.72, bc);
      blk(K, body, 1.29, 1.32, 0.665, 0.95, -0.72, 0.72, bc);
      for (const sd of [1, -1]) blk(K, trim, 1.29, 1.33, 0.95, 1.7, sd * 0.66 - 0.02, sd * 0.66 + 0.02, dk);
      blk(K, trim, 1.29, 1.33, 1.68, 1.72, -0.68, 0.68, dk);
      blk(K, trim, 1.3, 1.32, 1.3, 1.34, -0.66, 0.66, dk);
      chassis(K, 0.9, 3.3, 0.5, { flap: 0.1 });
      blk(K, trim, 3.34, 3.38, 0.42, 0.5, -0.66, 0.66, dk); // 後ろのバンパー
      truckTail(K, 3.385, 0.55, 0.5, 0.22);
      K.plates("y4", 0.48, 0, { rearAt: [K.X(3.396), 0.44, 0], fixed: true });
      K.wheels(ctx.cell(128, 128, wheelArt({ style: "steel", n: 6, face: "#1c1d20", dark: "#08080a", rim: "#1c1d20", hub: 0.26, hubCol: "#b9bdc2", hole: 0.07, holeL: 0.08, nuts: 4 })));
      interior(trim, { L: S.L, x0: 0.25, x1: 1.22, w: 0.6, floor: 0.76, rows: [[0.95, 2]], dash: 0.4, B: K.B }, ctx.rnd);
    },
  });

  // いすゞ エルフ(2tトラック・標準キャブ・箱形の荷室): 4690 × 1760 × 2820mm(荷室を含む)、ホイールベース 2490、タイヤ 195/75R15(後ろは2本組)
  // o: id / box 箱の色 / rib 箱の横のたての筋 / livery 箱に描く絵(c, w, h) / colors 運転席の色 / plate / name
  const elf = (o) => ({
    id: o.id, maker: "Isuzu", name: o.name || "Elf", jp: o.jp || "いすゞ エルフ", kind: "truck", plate: o.plate || "g4", L: 4.69, W: 1.76, H: 2.82, share: o.share || 1, colors: o.colors,
    make(parts, ctx) {
      const S = {
        L: 4.69, len: 1.62, axle: [1.01, 3.5], track: [1.39, 1.43], tyre: { r: 0.337, w: 0.195, rim: 0.205 }, gap: 0.055,
        top: [[0, 0.74], [0.008, 0.9], [0.025, 1.04], [0.05, 1.12], [0.075, 1.16], [0.43, 1.86], [0.55, 1.93], [0.9, 1.97], [1.5, 1.965], [1.62, 1.955]],
        belt: [[0, 0.74], [0.015, 0.98], [0.05, 1.1], [0.09, 1.15], [0.3, 1.17], [1.62, 1.17]],
        bot: [[0, 0.5], [0.012, 0.46], [0.05, 0.44], [1.62, 0.5]],
        plan: [[0, 0.75], [0.012, 0.8], [0.04, 0.835], [0.1, 0.8475], [1.62, 0.8475]],
        shoulder: 0.012, lean: [[0, 13], [0.6, 7], [1.62, 6]], crown: 0.025, sweep: 0.09, sweepR: 0, rail: 0.07, wy: 0.5,
        zone: { cowl: 0.075, rf: 0.57, rr: 9, gb: 9.1 },
        dlo: [[0.24, 0.5], [0.56, 1.25]], blackPillar: [[0.5, 0.56]],
      };
      const K = kit(S, parts, ctx), { f, gl, lit, em } = K, { body, trim, lamp } = parts, dk = { col: rgb(0x141516) }, AL = 0xb9bdc2;
      // --- 顔: ライトの間に濃い灰色の板と ISUZU の文字・下に大きなバンパー ---
      gl("front", rect(-0.53, 0.86, 0.53, 1.05), 0x25282c);
      for (const y of [0.9, 1.0]) f("front", rect(-0.5, y - 0.006, 0.5, y + 0.006), 0x0c0d0e, { z: 1 });
      em("front", 0, 0.95, 0.34, 0.085, ctx.EM.isuzu, { tilt: 0.1, eps: 0.014 });
      gl("front", rrect(0.545, 0.835, 0.81, 1.05, 0.03), 0x17191c, { mirror: true });
      f("front", rrect(0.56, 0.93, 0.79, 1.035, 0.02, 2), 0xdfe6ea, { mirror: true, z: 1 });
      f("front", ell(0.65, 0.983, 0.04, 0.04, 10), 0x4a545f, { mirror: true, z: 2 });
      f("front", rrect(0.56, 0.85, 0.79, 0.92, 0.02, 2), 0xe8a23a, { mirror: true, z: 1 });
      lit("front", rrect(0.57, 0.94, 0.78, 1.025, 0.02, 2), 0xfff6e0, 2.6, { mirror: true });
      f("front", rect(-0.5, 0.6, 0.5, 0.67), 0x0c0d0e);
      f("front", ell(0.68, 0.63, 0.04, 0.035, 8), 0xdfe6ea, { mirror: true });
      K.wipers(1.2, 0.08, 0.56);
      f("rear", rect(-0.4, 1.3, 0.4, 1.7), 0x1a222b, { depth: 9 });
      // --- 横: ドアの線・取っ手・足をかける段・高い所の大きなミラー ---
      K.vline(0.24, 0.5, 1.15);
      K.vline(1.28, 0.75, 1.9);
      K.handle(1.16, 1.06, { hex: 0x101113 });
      for (const sd of [1, -1]) {
        addGeo(trim, box(0.03, 0.55, 0.03), M4(K.X(0.2), 1.52, sd * 0.93), dk);
        addGeo(trim, box(0.03, 0.03, 0.12), M4(K.X(0.2), 1.28, sd * 0.89), dk);
        addGeo(trim, box(0.03, 0.03, 0.12), M4(K.X(0.2), 1.76, sd * 0.89), dk);
        addGeo(trim, box(0.05, 0.36, 0.2), M4(K.X(0.2), 1.58, sd * 1.0), dk);
        addGeo(trim, box(0.008, 0.32, 0.17), M4(K.X(0.23), 1.58, sd * 1.0), { col: rgb(0x9fb0bf) });
        blk(K, trim, 0.55, 0.9, 0.36, 0.42, sd * 0.82 - 0.06, sd * 0.82 + 0.06, dk);
      }
      // --- 車台・燃料タンク・横のガード・後ろのバンパーとランプ ---
      chassis(K, 0.5, 4.62, 0.6, { dual: true, flap: 0.24 });
      blk(K, trim, 2.0, 2.65, 0.38, 0.66, 0.42, 0.8, { col: rgb(0x6f7479) });
      blk(K, trim, 1.75, 1.95, 0.4, 0.66, -0.8, -0.42, { col: rgb(0x1b1c1e) });
      for (const sd of [1, -1]) for (const y of [0.42, 0.58]) blk(K, trim, 1.95, 2.95, y - 0.035, y + 0.035, sd * 0.85 - 0.012, sd * 0.85 + 0.012, { col: rgb(0xd8dadc) });
      blk(K, trim, 4.62, 4.68, 0.44, 0.54, -0.82, 0.82, dk);
      truckTail(K, 4.68, 0.66, 0.6, 0.3);
      // --- 荷室(箱): 板と、角・ふちのアルミの枠。後ろは観音開きのとびら ---
      const bx0 = 1.72, bx1 = 4.69, by0 = 0.86, by1 = 2.82, bw = 0.88, bcol = { col: rgb(o.box) }, fr = { col: rgb(AL) };
      blk(K, trim, bx0, bx1, by0, by1, -bw, bw, bcol);
      for (const sd of [1, -1]) {
        for (const y of [by0, by1 - 0.06]) blk(K, trim, bx0 - 0.004, bx1 + 0.004, y, y + 0.06, sd * bw - 0.006, sd * bw + 0.006, fr);
        for (const x of [bx0, bx1 - 0.06]) blk(K, trim, x, x + 0.06, by0, by1, sd * bw - 0.006, sd * bw + 0.006, fr);
        if (o.rib) for (let x = bx0 + 0.3; x < bx1 - 0.15; x += 0.297) blk(K, trim, x - 0.012, x + 0.012, by0 + 0.06, by1 - 0.06, sd * bw - 0.004, sd * bw + 0.004, { col: rgb(0xa6abb0) });
      }
      const xr = K.X(bx1) - 0.005; // 後ろの面
      for (const [y0, y1, z0, z1] of [[by0, by0 + 0.07, -bw, bw], [by1 - 0.07, by1, -bw, bw], [by0, by1, -bw, -bw + 0.07], [by0, by1, bw - 0.07, bw], [by0, by1, -0.012, 0.012]]) addGeo(trim, box(0.012, y1 - y0, z1 - z0), M4(xr, (y0 + y1) / 2, (z0 + z1) / 2), fr);
      for (const z of [-0.6, -0.28, 0.28, 0.6]) addGeo(trim, box(0.02, by1 - by0 - 0.2, 0.025), M4(xr - 0.008, (by0 + by1) / 2, z), { col: rgb(0xcfd3d6) }); // とびらの棒
      for (const z of [-0.28, 0.28]) addGeo(trim, box(0.03, 0.05, 0.2), M4(xr - 0.012, 1.3, z), dk);
      blk(K, trim, bx0 - 0.02, bx0, by0, by1, -bw, bw, fr);
      if (o.livery) {
        const uv = ctx.cell(512, 192, o.livery), lw = 2.3, lh = lw * (192 / 512);
        for (const sd of [1, -1]) quadAt(trim, [K.X((bx0 + bx1) / 2), by0 + (by1 - by0) * 0.56, sd * (bw + 0.009)], [0, 0, sd], lw, lh, uv);
        quadAt(trim, [xr - 0.02, by0 + (by1 - by0) * 0.72, 0], [-1, 0, 0], 1.3, 1.3 * (192 / 512), uv);
      }
      K.plates(o.plate || "g4", 0.57, 0, { rearAt: [K.X(4.685), 0.6, -0.3], fixed: true });
      K.wheels(ctx.cell(128, 128, wheelArt({ style: "steel", n: 6, face: "#d6d8da", dark: "#1c1d20", rim: "#d6d8da", hub: 0.36, hubCol: "#c2c5c8", hole: 0.085, holeL: 0.1, nuts: 6 })), { dual: true, inset: 0.05 });
      interior(trim, { L: S.L, x0: 0.25, x1: 1.56, w: 0.66, floor: 1.0, rows: [[1.0, 2]], dash: 0.42, B: K.B }, ctx.rnd);
    },
  });
  def(elf({ id: "elf", box: 0xeeeeea, colors: [[0xf3f3ef, null, 3, "ホワイト(白い箱)"]], share: 0.55 }));
  def(elf({ id: "elf_alu", box: 0xc3c7cb, rib: true, colors: [[0xf3f3ef, null, 2, "ホワイト(アルミの箱)"], [0x2a4f8f, null, 0.6, "ブルー(アルミの箱)"]], share: 0.45 }));
  // 郵便の赤いトラック(色と「〒・日本郵便」の文字で描く)
  def(elf({
    id: "elf_post", name: "Elf (日本郵便)", box: 0xc8102e, colors: [[0xc8102e, null, 1, "郵便の赤"]], share: 0.3,
    livery: (c, w, h) => {
      c.fillStyle = "#ffffff";
      c.fillRect(h * 0.12, h * 0.2, h * 0.5, h * 0.09);
      c.fillRect(h * 0.12, h * 0.38, h * 0.5, h * 0.09);
      c.fillRect(h * 0.32, h * 0.38, h * 0.1, h * 0.44);
      label(c, "日本郵便", w * 0.62, h * 0.42, h * 0.36, { jp: true, w: 900, fill: "#ffffff", max: w * 0.58 });
      label(c, "JAPAN POST", w * 0.62, h * 0.78, h * 0.15, { w: 700, fill: "#ffffff", max: w * 0.58 });
    },
  }));

  // 日産 GT-R(R35・2017年型〜): 4710 × 1895 × 1370mm、ホイールベース 2780、トレッド 1590/1600、タイヤ 前255/40R20・後285/35R20
  def({
    id: "gtr", maker: "Nissan", name: "GT-R", jp: "日産 GT-R", kind: "sport", plate: "w3", L: 4.71, W: 1.895, H: 1.37, share: 1,
    colors: [[0xb7bbc0, null, 1.2, "アルティメイトメタルシルバー"], [0xeeeeea, null, 1.2, "ブリリアントホワイトパール"], [0x141518, null, 1, "メテオフレークブラックパール"], [0x1c4c9e, null, 0.9, "ワンガンブルー"], [0xb4121c, null, 0.8, "バイブラントレッド"], [0x4b4e53, null, 0.5, "ダークメタルグレー"]],
    make(parts, ctx) {
      const S = {
        L: 4.71, axle: [0.945, 3.725], track: [1.59, 1.6], tyre: { r: 0.356, w: 0.255, rim: 0.264 }, tyreR: { r: 0.354, w: 0.285, rim: 0.264 }, gap: 0.045, flare: [0.02, 0.03],
        top: [[0, 0.62], [0.02, 0.7], [0.08, 0.76], [0.4, 0.84], [0.9, 0.92], [1.35, 0.975], [1.42, 0.995], [1.8, 1.2], [2.1, 1.325], [2.45, 1.37], [2.9, 1.345], [3.3, 1.26], [3.65, 1.13], [3.95, 1.035], [4.1, 1.012], [4.5, 0.992], [4.62, 0.975], [4.675, 0.9], [4.7, 0.7], [4.71, 0.5]],
        belt: [[0, 0.62], [0.04, 0.7], [0.4, 0.8], [1.0, 0.88], [1.5, 0.915], [2.2, 0.94], [3.0, 0.97], [3.6, 1.0], [4.2, 1.0], [4.62, 0.97], [4.71, 0.8]],
        bot: [[0, 0.26], [0.02, 0.2], [0.1, 0.15], [0.4, 0.12], [4.2, 0.13], [4.5, 0.2], [4.68, 0.28], [4.71, 0.34]],
        plan: [[0, 0.66], [0.03, 0.78], [0.1, 0.86], [0.3, 0.92], [0.8, 0.9475], [1.6, 0.94], [2.5, 0.935], [3.4, 0.9475], [4.2, 0.93], [4.5, 0.88], [4.65, 0.8], [4.71, 0.68]],
        shoulder: [[0, 0.03], [1.0, 0.05], [2.0, 0.06], [3.0, 0.09], [3.7, 0.11], [4.4, 0.07], [4.71, 0.03]], lean: [[1.4, 30], [2.2, 26], [3.2, 28], [3.9, 36]], crown: 0.02, sweep: 0.2, sweepR: 0.14, rail: 0.06, wy: 0.55,
        zone: { cowl: 1.42, rf: 2.12, rr: 3.02, gb: 3.95 },
        dlo: [[1.62, 2.72], [2.78, 3.12]], blackPillar: [[2.72, 2.78]], blackRail: [[1.42, 2.14]],
      };
      const K = kit(S, parts, ctx), { f, gl, lit, stop, em } = K, { body, trim, brake } = parts;
      // --- 顔: 大きな六角形の黒いグリルに銀のV字・フェンダーの上へ伸びる角ばったライト ---
      gl("front", [[-0.4, 0.7], [0.4, 0.7], [0.47, 0.52], [0.36, 0.3], [-0.36, 0.3], [-0.47, 0.52]], 0x0a0a0b);
      f("front", path([[-0.385, 0.69], [-0.27, 0.46], [0.27, 0.46], [0.385, 0.69]], 0.03), 0x8d9399, { z: 1 });
      for (let k = 0; k < 3; k++) f("front", rect(-0.34, 0.33 + k * 0.035, 0.34, 0.338 + k * 0.035), 0x2a2d31, { z: 1 });
      em("front", 0, 0.615, 0.15, 0.06, ctx.EM.gtr, { tilt: 0.3, eps: 0.014 });
      gl("front", [[0.52, 0.5], [0.8, 0.52], [0.78, 0.34], [0.5, 0.3]], 0x0a0a0b, { mirror: true });
      f("front", seg(0.755, 0.36, 0.785, 0.5, 0.022), 0xf2f6fa, { mirror: true, z: 1 });
      lit("front", seg(0.755, 0.36, 0.785, 0.5, 0.022), 0xfff8ea, 2.4, { mirror: true });
      gl("wrapF", [[0.52, 0.72], [0.66, 0.7], [1.04, 0.84], [1.0, 0.885], [0.6, 0.795]], 0x101214);
      f("wrapF", path([[0.56, 0.728], [0.7, 0.737], [0.99, 0.86]], 0.016), 0xf2f6fa, { z: 1 });
      f("wrapF", ell(0.66, 0.763, 0.035, 0.022, 8), 0x55606c, { z: 1 });
      f("wrapF", ell(0.78, 0.8, 0.035, 0.022, 8), 0x55606c, { z: 1 });
      lit("wrapF", path([[0.56, 0.728], [0.7, 0.737], [0.99, 0.86]], 0.018), 0xfff8ea, 2.6);
      lit("wrapF", ell(0.66, 0.763, 0.033, 0.02, 8), 0xfff8ea, 3);
      gl("top", [[0.7, 0.2], [0.92, 0.22], [0.92, 0.3], [0.7, 0.25]], 0x0a0a0b, { mirror: true }); // ボンネットの空気取り
      K.wipers(1.02, 0.1, 0.6);
      // --- 後ろ: 丸いランプが4つ(赤い輪)・4本出しのマフラー・羽根 ---
      for (const [z, r] of [[0.61, 0.098], [0.365, 0.08]]) {
        gl("rear", ell(z, 0.82, r, r, 16), 0x0b0b0c, { mirror: true });
        f("rear", ring(z, 0.82, r * 0.52, r * 0.9, 16), 0xc0141c, { mirror: true, z: 1 });
        f("rear", ell(z, 0.82, r * 0.3, r * 0.3, 8), 0x7a0c12, { mirror: true, z: 1 });
        lit("rear", ring(z, 0.82, r * 0.55, r * 0.88, 16), 0xff2a1c, 2, { mirror: true });
        stop("rear", ell(z, 0.82, r * 0.5, r * 0.5, 10), { mirror: true });
      }
      em("rear", 0, 0.865, 0.15, 0.06, ctx.EM.gtr, { tilt: 0.5 });
      gl("rear", [[-0.78, 0.43], [0.78, 0.43], [0.7, 0.2], [-0.7, 0.2]], 0x0b0b0c);
      for (const z of [0.42, 0.62]) {
        f("rear", ring(z, 0.3, 0.045, 0.062, 12), 0xb9bdc2, { mirror: true, z: 1 });
        f("rear", ell(z, 0.3, 0.045, 0.045, 10), 0x050506, { mirror: true, z: 1 });
      }
      K.plates("w3", 0.385, 0.6);
      const wy = 1.135, wx = K.X(4.47);
      addGeo(body, box(0.24, 0.03, 1.52), M4(wx, wy, 0, 0, 0, -0.06), { slot: 0 });
      for (const sd of [1, -1]) {
        addGeo(body, box(0.28, 0.1, 0.02), M4(wx, wy - 0.02, sd * 0.77), { slot: 0 });
        addGeo(body, box(0.16, 0.13, 0.04), M4(wx + 0.02, wy - 0.07, sd * 0.42), { slot: 0 });
      }
      addGeo(brake, box(0.012, 0.014, 0.36), M4(wx - 0.125, wy, 0), { col: rgb(0xff2a18, 3) });
      // --- 横: 前のタイヤの後ろの空気抜き・ドアの線・銀の取っ手・すその黒 ---
      gl("side", [[1.36, 0.6], [1.5, 0.66], [1.5, 0.79], [1.36, 0.73]], 0x0a0a0b);
      gl("side", rect(1.38, 0.125, 3.32, 0.2), 0x0b0b0c);
      K.vline(1.6, 0.22, 0.91);
      K.vline(2.76, 0.22, 0.98);
      K.handle(2.6, 0.875, { hex: 0xc9cdd1 });
      for (const sd of [1, -1]) mirror(body, trim, K.X(1.72), 0.99, sd * 0.86, sd, { arm: 0.08, sy: 0.11, sz: 0.2 });
      const wa = { style: "spoke", n: 15, wd: 0.05, face: "#9da3a9", dark: "#0e0f11", rim: "#8d9399", hub: 0.15 };
      K.wheels(ctx.cell(160, 160, wheelArt(wa)), { caliper: 0xc98a1c, disc: 0x7a7e83 });
      interior(trim, { L: S.L, x0: 1.6, x1: 3.5, w: 0.66, floor: 0.4, rows: [[2.45, 2], [3.2, 2]], dash: 1.95, B: K.B }, ctx.rnd);
    },
  });

  // トヨタ GR スープラ(A90・2019年〜): 4380 × 1865 × 1290mm、ホイールベース 2470、トレッド 1595/1590、タイヤ 前255/35R19・後275/35R19
  def({
    id: "supra", maker: "Toyota", name: "GR Supra", jp: "トヨタ GR スープラ", kind: "sport", plate: "w3", L: 4.38, W: 1.865, H: 1.29, share: 1,
    colors: [[0xc2181e, null, 1, "プロミネンスレッド"], [0xeeeeea, null, 1.2, "ホワイトメタリック"], [0x6a6e73, null, 0.8, "マットストームグレーメタリック"], [0xe0be18, null, 0.7, "ライトニングイエロー"], [0x1b3d8a, null, 0.7, "ディープブルーメタリック"], [0x131416, null, 0.8, "ブラックメタリック"]],
    make(parts, ctx) {
      const S = {
        L: 4.38, axle: [0.96, 3.43], track: [1.595, 1.59], tyre: { r: 0.3305, w: 0.255, rim: 0.25 }, tyreR: { r: 0.3375, w: 0.275, rim: 0.25 }, gap: 0.045, flare: [0.025, 0.045],
        top: [[0, 0.52], [0.02, 0.57], [0.1, 0.63], [0.5, 0.745], [1.2, 0.865], [1.6, 0.918], [1.68, 0.94], [2.0, 1.12], [2.35, 1.255], [2.6, 1.29], [2.9, 1.255], [3.25, 1.15], [3.6, 1.02], [3.9, 0.965], [4.1, 0.972], [4.22, 0.995], [4.27, 0.965], [4.33, 0.85], [4.365, 0.68], [4.38, 0.52]],
        belt: [[0, 0.52], [0.04, 0.6], [0.5, 0.74], [1.2, 0.84], [1.8, 0.89], [2.6, 0.92], [3.2, 0.97], [3.7, 0.985], [4.2, 0.975], [4.38, 0.8]],
        bot: [[0, 0.24], [0.02, 0.19], [0.1, 0.14], [0.4, 0.12], [3.9, 0.13], [4.2, 0.2], [4.36, 0.27], [4.38, 0.32]],
        plan: [[0, 0.42], [0.03, 0.6], [0.1, 0.74], [0.3, 0.85], [0.8, 0.915], [1.5, 0.92], [2.3, 0.905], [3.0, 0.925], [3.5, 0.9325], [4.0, 0.9], [4.25, 0.83], [4.35, 0.74], [4.38, 0.62]],
        shoulder: [[0, 0.03], [1.0, 0.06], [2.0, 0.08], [2.8, 0.11], [3.4, 0.16], [4.0, 0.1], [4.38, 0.04]], lean: [[1.6, 34], [2.4, 30], [3.0, 32], [3.6, 40]], crown: 0.03, sweep: 0.22, sweepR: 0.16, rail: 0.055, wy: 0.55,
        zone: { cowl: 1.66, rf: 2.37, rr: 2.95, gb: 3.62 },
        dlo: [[1.86, 2.9], [2.95, 3.2]], blackRail: [[1.66, 2.4]],
      };
      const K = kit(S, parts, ctx), { f, gl, lit, stop, em } = K, { body, trim } = parts;
      // --- 顔: とがった鼻先・真ん中と左右の3つの口・後ろへ流れるしずく形のライト ---
      gl("front", [[-0.2, 0.47], [0.2, 0.47], [0.26, 0.27], [-0.26, 0.27]], 0x0a0a0b);
      gl("front", [[0.31, 0.46], [0.74, 0.5], [0.78, 0.3], [0.35, 0.24]], 0x0a0a0b, { mirror: true });
      f("front", rect(0.36, 0.36, 0.74, 0.37), 0x2a2d31, { mirror: true, z: 1 });
      gl("wrapF", [[0.38, 0.565], [0.62, 0.56], [1.04, 0.69], [1.02, 0.735], [0.6, 0.665], [0.4, 0.615]], 0x101214);
      for (let k = 0; k < 3; k++) f("wrapF", ell(0.5 + k * 0.105, 0.598 + k * 0.022, 0.034, 0.024, 8), 0xcfd8df, { z: 1 });
      f("wrapF", path([[0.42, 0.578], [0.62, 0.575], [1.0, 0.692]], 0.012), 0xf2f6fa, { z: 1 });
      lit("wrapF", path([[0.42, 0.578], [0.62, 0.575], [1.0, 0.692]], 0.016), 0xfff8ea, 2.6);
      for (let k = 0; k < 2; k++) lit("wrapF", ell(0.5 + k * 0.105, 0.598 + k * 0.022, 0.032, 0.022, 8), 0xfff8ea, 3);
      em("front", 0, 0.545, 0.1, 0.068, ctx.EM.toyota, { tilt: 1 });
      K.wipers(0.965, 0.1, 0.56);
      // --- 後ろ: 細い台形のランプ(輪の形に光る)・はね上がった後ろの端・真ん中の小さな赤い灯り・2本のマフラー ---
      gl("wrapR", [[0.46, 0.8], [0.92, 0.845], [0.94, 0.935], [0.48, 0.9]], 0x0b0b0c);
      const loop = [[0.5, 0.825], [0.9, 0.862], [0.915, 0.915], [0.51, 0.882], [0.5, 0.825]];
      f("wrapR", path(loop, 0.016), 0xc5141c, { z: 1 });
      lit("wrapR", path(loop, 0.018), 0xff2a1c, 2);
      stop("wrapR", [[0.52, 0.84], [0.89, 0.874], [0.9, 0.902], [0.525, 0.87]]);
      stop("rear", rect(-0.2, 0.975, 0.2, 0.988), { on: "all" });
      gl("rear", [[-0.72, 0.45], [0.72, 0.45], [0.64, 0.2], [-0.64, 0.2]], 0x0b0b0c);
      f("rear", rect(-0.03, 0.25, 0.03, 0.37), 0xb5121a, { z: 1 });
      f("rear", ring(0.42, 0.3, 0.045, 0.062, 12), 0xb9bdc2, { mirror: true, z: 1 });
      f("rear", ell(0.42, 0.3, 0.045, 0.045, 10), 0x050506, { mirror: true, z: 1 });
      em("rear", 0, 0.87, 0.1, 0.068, ctx.EM.toyota, { tilt: 0.7 });
      em("rear", 0.5, 0.75, 0.24, 0.045, ctx.cell(240, 45, badge("GR Supra", { it: true })), { tilt: 0.7 });
      em("rear", -0.52, 0.75, 0.075, 0.075, ctx.EM.gr, { tilt: 0.7 });
      K.plates("w3", 0.36, 0.6);
      // --- 横: ドアの後ろの黒い空気抜き・ドアの線・すその黒 ---
      gl("side", [[2.96, 0.6], [3.1, 0.68], [3.08, 0.87], [2.94, 0.8]], 0x0a0a0b);
      gl("side", rect(1.4, 0.125, 3.02, 0.2), 0x0b0b0c);
      K.vline(1.9, 0.22, 0.89);
      K.vline(2.92, 0.22, 0.96);
      K.handle(2.76, 0.86);
      for (const sd of [1, -1]) mirror(body, trim, K.X(1.95), 0.97, sd * 0.84, sd, { black: true, arm: 0.08, sy: 0.1, sz: 0.19 });
      K.wheels(ctx.cell(160, 160, wheelArt({ style: "twin", n: 5, face: "#cfd3d7", dark: "#141517", edge: "#141517", rim: "#1a1b1e", hub: 0.18, gap: 0.2 })), { caliper: 0xc81e24, disc: 0x7a7e83 });
      interior(trim, { L: S.L, x0: 1.8, x1: 3.2, w: 0.64, floor: 0.36, rows: [[2.6, 2]], dash: 2.08, B: K.B }, ctx.rnd);
    },
  });

  // ポルシェ 911(992 カレラ): 4519 × 1852 × 1298mm、ホイールベース 2450、トレッド 1589/1557、タイヤ 前235/40R19・後295/35R20
  def({
    id: "p911", maker: "Porsche", name: "911 Carrera", jp: "ポルシェ 911", kind: "sport", plate: "w3", L: 4.519, W: 1.852, H: 1.298, share: 1,
    colors: [[0xc4141c, null, 1, "ガーズレッド"], [0xf0f0ec, null, 1.2, "ホワイト"], [0xb2b6ba, null, 1.1, "GTシルバーメタリック"], [0x121315, null, 1, "ブラック"], [0x1a3260, null, 0.7, "ゲンチアンブルーメタリック"], [0xbdbeb6, null, 0.6, "クレヨン"], [0xe6c200, null, 0.5, "レーシングイエロー"]],
    make(parts, ctx) {
      const S = {
        L: 4.519, axle: [0.985, 3.435], track: [1.589, 1.557], tyre: { r: 0.335, w: 0.235, rim: 0.25 }, tyreR: { r: 0.357, w: 0.295, rim: 0.264 }, gap: 0.045, flare: [0.02, 0.05], valley: true,
        top: [[0, 0.5], [0.02, 0.545], [0.15, 0.6], [0.6, 0.72], [1.0, 0.825], [1.3, 0.895], [1.38, 0.92], [1.7, 1.1], [2.05, 1.255], [2.4, 1.298], [2.8, 1.265], [3.2, 1.165], [3.6, 1.03], [3.95, 0.915], [4.25, 0.82], [4.4, 0.765], [4.46, 0.7], [4.5, 0.58], [4.519, 0.44]],
        belt: [[0, 0.5], [0.03, 0.57], [0.12, 0.655], [0.35, 0.74], [0.8, 0.82], [1.3, 0.875], [1.7, 0.9], [2.4, 0.915], [3.0, 0.93], [3.5, 0.93], [4.0, 0.88], [4.35, 0.79], [4.519, 0.6]],
        bot: [[0, 0.26], [0.02, 0.2], [0.1, 0.15], [0.4, 0.12], [4.0, 0.13], [4.3, 0.2], [4.48, 0.27], [4.519, 0.33]],
        plan: [[0, 0.5], [0.03, 0.64], [0.12, 0.76], [0.35, 0.86], [0.9, 0.905], [1.6, 0.9], [2.4, 0.89], [3.0, 0.915], [3.5, 0.926], [4.0, 0.9], [4.3, 0.84], [4.45, 0.76], [4.519, 0.6]],
        shoulder: [[0, 0.03], [1.0, 0.07], [1.8, 0.1], [2.6, 0.14], [3.3, 0.2], [4.0, 0.14], [4.519, 0.05]], lean: [[1.3, 34], [2.2, 30], [3.0, 34], [3.5, 42]], crown: 0.03, sweep: 0.2, sweepR: 0.16, rail: 0.055, wy: 0.55,
        zone: { cowl: 1.36, rf: 2.07, rr: 2.78, gb: 3.45 },
        dlo: [[1.55, 2.62], [2.68, 3.18]], blackPillar: [[2.62, 2.68]],
      };
      const K = kit(S, parts, ctx), { f, gl, lit, stop, em } = K, { body, trim } = parts;
      // --- 顔: 盛り上がったフェンダーの上の丸いライト(4つの点の光)・その間の低いボンネット・下に横長の黒い口 ---
      gl("front", ell(0.665, 0.66, 0.11, 0.095, 16), 0x15171a, { mirror: true });
      f("front", ell(0.665, 0.66, 0.09, 0.076, 14), 0xcfd6dc, { mirror: true, z: 1 });
      f("front", ell(0.665, 0.66, 0.056, 0.047, 10), 0x39414b, { mirror: true, z: 2 });
      for (const [dz, dy] of [[-0.05, -0.04], [0.05, -0.04], [-0.05, 0.04], [0.05, 0.04]]) {
        f("front", ell(0.665 + dz, 0.66 + dy, 0.015, 0.013, 6), 0xf6f9fb, { mirror: true, z: 3 });
        lit("front", ell(0.665 + dz, 0.66 + dy, 0.02, 0.017, 6), 0xfff8ea, 3, { mirror: true });
      }
      gl("front", [[-0.78, 0.42], [0.78, 0.42], [0.7, 0.22], [-0.7, 0.22]], 0x0a0a0b);
      for (let k = 0; k < 3; k++) f("front", rect(-0.72 + k * 0.01, 0.26 + k * 0.045, 0.72 - k * 0.01, 0.27 + k * 0.045), 0x2e3136, { z: 1 });
      f("front", rect(0.42, 0.44, 0.78, 0.456), 0xf2f6fa, { mirror: true });
      lit("front", rect(0.42, 0.44, 0.78, 0.456), 0xfff8ea, 2.2, { mirror: true });
      em("top", 0.2, 0, 0.062, 0.08, ctx.EM.porsche, { tilt: 1, eps: 0.006 });
      K.wipers(0.945, 0.1, 0.56);
      // --- 後ろ: 端から端までの細い赤い光の線・その下に PORSCHE の文字・エンジンのふたのたての桟 ---
      gl("rear", rect(-0.84, 0.69, 0.84, 0.78), 0x0a0a0b);
      gl("wrapR", [[0.8, 0.69], [1.0, 0.685], [1.0, 0.775], [0.8, 0.78]], 0x0a0a0b);
      f("rear", rect(-0.82, 0.75, 0.82, 0.766), 0xc5141c, { z: 1 });
      f("wrapR", [[0.8, 0.75], [0.98, 0.745], [0.98, 0.762], [0.8, 0.766]], 0xc5141c, { z: 1 });
      lit("rear", rect(-0.82, 0.75, 0.82, 0.766), 0xff2a1c, 2.1);
      lit("wrapR", [[0.8, 0.75], [0.98, 0.745], [0.98, 0.762], [0.8, 0.766]], 0xff2a1c, 2.1);
      stop("rear", rect(-0.82, 0.742, -0.42, 0.772), { mirror: true });
      em("rear", 0, 0.718, 0.5, 0.04, ctx.cell(420, 36, badge("P O R S C H E", { w: 700 })), { tilt: 0.8, eps: 0.012 });
      gl("top", rect(3.62, -0.36, 4.06, 0.36), 0x0a0a0b, { ny: 0.1 });
      for (let k = -4; k <= 4; k++) if (k) f("top", rect(3.64, k * 0.075 - 0.007, 4.04, k * 0.075 + 0.007), 0x9a9fa5, { z: 1, ny: 0.1, on: "all" });
      stop("top", rect(3.66, -0.014, 4.02, 0.014), { ny: 0.1 });
      gl("rear", [[-0.74, 0.47], [0.74, 0.47], [0.68, 0.22], [-0.68, 0.22]], 0x0b0b0c);
      f("rear", ring(0.3, 0.3, 0.05, 0.068, 12, 0, Math.PI * 2, 0.62), 0xb9bdc2, { mirror: true, z: 1 });
      f("rear", ell(0.3, 0.3, 0.05, 0.031, 10), 0x050506, { mirror: true, z: 1 });
      em("rear", 0, 0.635, 0.3, 0.04, ctx.cell(300, 40, badge("911 Carrera", { it: true, w: 600 })), { tilt: 0.8 });
      f("rear", rect(0.5, 0.5, 0.7, 0.52), 0xb0101a, { mirror: true });
      K.plates("w3", 0.33, 0.54);
      // --- 横: ドアの線・取っ手・すその黒 ---
      gl("side", rect(1.42, 0.125, 3.0, 0.19), 0x0b0b0c);
      K.vline(1.52, 0.22, 0.88);
      K.vline(2.66, 0.22, 0.93);
      K.handle(2.5, 0.85);
      for (const sd of [1, -1]) mirror(body, trim, K.X(1.62), 0.96, sd * 0.82, sd, { arm: 0.07, sy: 0.1, sz: 0.19 });
      const wa = { style: "twin", n: 5, face: "#d0d4d8", dark: "#2c2f33", edge: "#3a3d42", rim: "#c9cdd1", hub: 0.17, gap: 0.17, cap: "#c9a23a" };
      K.wheels(ctx.cell(160, 160, wheelArt(wa)), { caliper: 0x17181a, disc: 0x7a7e83 });
      interior(trim, { L: S.L, x0: 1.5, x1: 3.1, w: 0.62, floor: 0.38, rows: [[2.3, 2]], dash: 1.85, B: K.B }, ctx.rnd);
    },
  });

  // ---------- 作る ----------
  let built = null;
  function build(T3, opt = {}) {
    if (built) return built;
    THREE = T3;
    tmpN = new THREE.Matrix3();
    tmpV = new THREE.Vector3();
    let seed = opt.seed || 20261201;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    AT = makeAtlas(opt.small ? 0.5 : 1);
    // みんなで使う絵: ナンバー・エンブレム
    const PL = {};
    for (const [k, n] of [["w3", 8], ["w5", 6], ["w4", 4], ["y5", 6], ["y4", 3], ["g5", 4], ["g4", 3]]) PL[k] = Array.from({ length: n }, () => AT.cell(144, 72, plateArt(k, rnd)));
    const EM = {};
    for (const k in EMBLEM) EM[k] = AT.cell(k === "isuzu" ? 192 : k === "gtr" ? 160 : 112, k === "isuzu" ? 48 : k === "toyota" || k === "daihatsu" ? 76 : k === "gtr" ? 64 : 112, EMBLEM[k]);
    const ctx = { AT, PL, EM, rnd, cell: (w, h, d) => AT.cell(w, h, d) };
    // 材質(全部の車で共通)
    const tex = new THREE.CanvasTexture(AT.cv);
    tex.encoding = THREE.sRGBEncoding;
    tex.anisotropy = 8;
    const mats = {
      paint: new THREE.MeshPhysicalMaterial({ vertexColors: true, metalness: 0.45, roughness: 0.42, envMapIntensity: 0.9, clearcoat: 1, clearcoatRoughness: 0.06 }), // つやのある上塗り
      trim: new THREE.MeshLambertMaterial({ vertexColors: true, map: tex, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }), // 細部(つやなし。絵つき)
      glass: new THREE.MeshStandardMaterial({ color: 0x1a2630, vertexColors: true, metalness: 0.6, roughness: 0.05, envMapIntensity: 1.5, transparent: true, opacity: 0.62, depthWrite: false }), // 中が見えるガラス
      light: new THREE.MeshBasicMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), // ライトの光(そのままの色。夜と、ブレーキ中)
    };
    const geoOf = (b, alpha) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(b.p, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(b.n, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(b.u, 2));
      if (alpha) {
        const c4 = new Float32Array((b.c.length / 3) * 4);
        for (let i = 0; i < b.c.length / 3; i++) ((c4[i * 4] = b.c[i * 3]), (c4[i * 4 + 1] = b.c[i * 3 + 1]), (c4[i * 4 + 2] = b.c[i * 3 + 2]), (c4[i * 4 + 3] = b.a[i]));
        g.setAttribute("color", new THREE.BufferAttribute(c4, 4));
      } else g.setAttribute("color", new THREE.Float32BufferAttribute(b.c, 3));
      return g;
    };
    const list = [];
    for (const md of MODELS) {
      if (opt.only && !opt.only.includes(md.id)) continue;
      const body = new Buf(), trim = new Buf(), glass = new Buf(), lamp = new Buf(), brake = new Buf(), plate = new Buf();
      glass.a = [];
      const info = md.make({ body, trim, glass, lamp, brake, plate }, ctx) || {};
      // 色ちがい: 位置・向き・絵の位置は同じものを使い、色の表だけを作る
      const gT = geoOf(trim), gG = geoOf(glass, true), gL = lamp.count() ? geoOf(lamp) : null, gB = brake.count() ? geoOf(brake) : null, gP = plate.count() ? geoOf(plate) : null, g0 = geoOf(body);
      // 駐車場に置く車の細部(運転している人のいない形)。使うときに1回だけ作る
      const drv = trim.driver;
      let gT0 = null;
      const noDriver = () => {
        if (gT0 || !drv) return gT0 || gT;
        gT0 = new THREE.BufferGeometry();
        for (const [k, n] of [["position", 3], ["normal", 3], ["uv", 2], ["color", 3]]) {
          const src = gT.attributes[k].array, out = new Float32Array(src.length - (drv[1] - drv[0]) * n);
          out.set(src.subarray(0, drv[0] * n), 0);
          out.set(src.subarray(drv[1] * n), drv[0] * n);
          gT0.setAttribute(k, new THREE.BufferAttribute(out, n));
        }
        return gT0;
      };
      for (const v of md.colors) {
        const cb = rgb(v[0]), cr = rgb(v[1] == null ? v[0] : v[1]), ca = new Float32Array(body.c);
        for (let i = 0; i < body.s.length; i++) {
          const s = body.s[i];
          if (s === 0) (ca[i * 3] = cb[0]), (ca[i * 3 + 1] = cb[1]), (ca[i * 3 + 2] = cb[2]);
          else if (s === 1) (ca[i * 3] = cr[0]), (ca[i * 3 + 1] = cr[1]), (ca[i * 3 + 2] = cr[2]);
        }
        const gb = new THREE.BufferGeometry();
        for (const k of ["position", "normal", "uv"]) gb.setAttribute(k, g0.attributes[k]);
        gb.setAttribute("color", new THREE.BufferAttribute(ca, 3));
        const g = new THREE.Group();
        const mT = new THREE.Mesh(gT, mats.trim), mB = new THREE.Mesh(gb, mats.paint), mG = new THREE.Mesh(gG, mats.glass);
        g.add(mT, mB);
        if (gB) {
          const m = new THREE.Mesh(gB, mats.light);
          m.userData.brake = true;
          m.visible = false;
          g.add(m);
        }
        if (gL) {
          const m = new THREE.Mesh(gL, mats.light);
          m.userData.beam = true; // 夜だけ点ける(city.js の Traffic が切りかえる)
          m.visible = false;
          g.add(m);
        }
        if (gP) {
          const m = new THREE.Mesh(gP, mats.trim);
          m.userData.plate = md.plate; // ナンバー(1台ごとに、絵の中のちがう番号へ差しかえる)
          g.add(m);
        }
        g.add(mG);
        g.userData.size = [md.L * 1.25, md.W * 1.5];
        g.userData.model = { id: md.id, maker: md.maker, name: md.name, jp: md.jp, kind: md.kind, color: v[3] || "", L: md.L, W: md.W, H: md.H };
        const ent = { g, md, w: (md.share || 1) * (v[2] || 1), pg: null };
        // 駐車場用(人が乗っていない・ライトなし)の同じ車
        ent.parked = () => {
          if (ent.pg) return ent.pg;
          const pg = new THREE.Group();
          pg.add(new THREE.Mesh(noDriver(), mats.trim), new THREE.Mesh(gb, mats.paint));
          if (gP) pg.add(new THREE.Mesh(gP, mats.trim));
          pg.add(new THREE.Mesh(gG, mats.glass));
          pg.userData.size = g.userData.size;
          pg.userData.model = g.userData.model;
          return (ent.pg = pg);
        };
        list.push(ent);
      }
    }
    built = { list, mats, atlas: AT, plates: PL, models: MODELS.map((m) => ({ id: m.id, maker: m.maker, name: m.name, kind: m.kind, L: m.L, W: m.W, H: m.H })) };
    return built;
  }
  // 1台ごとのナンバー: 車の中のナンバーの形を自分用に写して、絵の中のちがう番号を見るようにする(形は小さな板2枚だけ)
  function newPlate(obj, rnd) {
    if (!built) return;
    obj.traverse((o) => {
      const k = o.isMesh && o.userData.plate;
      if (!k || !built.plates[k]) return;
      const list = built.plates[k], uv = list[Math.floor(rnd() * list.length)], g = o.geometry.clone(), U = g.attributes.uv;
      // 板の4すみ(6点 × 前後)。もとの絵の位置の、左右・上下のどちら側かで決める
      let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
      for (let i = 0; i < U.count; i++) ((u0 = Math.min(u0, U.getX(i))), (u1 = Math.max(u1, U.getX(i))), (v0 = Math.min(v0, U.getY(i))), (v1 = Math.max(v1, U.getY(i))));
      for (let i = 0; i < U.count; i++) U.setXY(i, U.getX(i) > (u0 + u1) / 2 ? uv[2] : uv[0], U.getY(i) > (v0 + v1) / 2 ? uv[3] : uv[1]);
      o.geometry = g;
      o.userData.own = true; // いなくなるときに捨てる
    });
  }
  // build = 全部の車種を作る(1回だけ) / newPlate = 1台ごとのナンバー / models = 車種の一覧(メーカー・車名・種類・寸法)
  return { build, newPlate, models: () => MODELS.map((m) => ({ id: m.id, maker: m.maker, name: m.name, jp: m.jp, kind: m.kind, L: m.L, W: m.W, H: m.H })) };
})();
