// 画面の文字: はじめの画面・レース中の表示・結果・ひと休み(HTML と SVG)。中身の計算はしない。C++ から受けとった数字を出すだけ
(() => {
  const KT = (window.KT ||= {});
  const I = KT.ICONS;
  const RIDERS = (KT.RIDERS = [["ホムラ", "#e8203c"], ["モモ", "#ff8cc4"], ["ナギ", "#2f8bff"], ["コガネ", "#ffc21a"], ["ワカバ", "#22c98a"], ["スミレ", "#9a5cff"], ["ダイチ", "#ff7a1a"], ["ユキオ", "#eef2f8"]]);
  // 数字は kart/src/sim.cpp の BIKES と同じ順(最高速・加速・曲がる・ドリフト・重さ・ダッシュ)。棒は、いちばん低い型を2割、高い型を満タンにして見せる
  const BIKES = (KT.BIKES = [["エアロ", "いちばん速い。曲がるのは少し苦手", [1.022, 0.9, 0.95, 0.97, 1, 1]], ["スプリント", "ダッシュが長くつづく", [1.008, 0.97, 0.97, 1.02, 1.08, 1.14]], ["オールラウンド", "くせがなく、乗りやすい", [1, 1, 1, 1, 1, 1]], ["クリテリウム", "加速と小回りがとくい。軽い", [0.985, 1.18, 1.09, 1.1, 0.88, 0.98]], ["どっしり", "重くて、当たり負けしない", [1.014, 0.88, 0.94, 1, 1.32, 1.04]]]);
  const CLS = (KT.CLASSES = [["ゆったり", "相手もゆっくり。はじめての人はここから"], ["ふつう", "ちょうどよい競り合い"], ["本気", "とても速い。相手も手ごわい"]]);
  const COURSES = (KT.COURSES = [["雨あかり市", "雨の夜のネオン街を3周"], ["本物の街", "地図のとおりの街を、端から端まで走る"], ["マグマの谷", "溶岩の海を、大ジャンプでこえる"]]);
  const STATS = ["最高速", "加速", "曲がる", "ドリフト", "重さ", "ダッシュ"];
  const RC = ["#ffc93a", "#b9cbe6", "#e8955a", "#7fd4ff", "#7fd4ff", "#8fa6d6", "#8fa6d6", "#8fa6d6"];
  const time = (KT.time = (t) => { if (!(t > 0)) return "0:00.00"; const c = Math.floor(t * 100 + 1e-6); return `${Math.floor(c / 6000)}:${String(Math.floor(c / 100) % 60).padStart(2, "0")}.${String(c % 100).padStart(2, "0")}`; });
  const el = (h) => { const t = document.createElement("template"); t.innerHTML = h.trim(); return t.content.firstElementChild; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  // 空中の向きの目もり: 横から見た絵(前後の回り)と、上から見た絵(横の回り)。上の弧の中に頭・前輪があれば、着地できる
  const SIDE = `<g fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round"><circle cx="-15" cy="14" r="10" stroke-width="3"/><circle cx="15" cy="14" r="10" stroke-width="3"/><path stroke-width="3" d="M-15 14 -2 14 9-3-7-3-15 14M-7-3-2 14M9-6 15 14"/><path stroke-width="5.5" d="M-7-7 4 1 0 15M-7-8 5-20 12-7"/></g><circle cx="11" cy="-26" r="5.6" fill="#fff"/>`;
  const TOP = `<g fill="none" stroke="#fff" stroke-linecap="round"><path stroke-width="4" d="M0-28V28"/><path stroke-width="3.4" d="M-13-15Q0-19 13-15"/><path stroke-width="4.4" d="M-12-1-12-14M12-1 12-14"/></g><ellipse cy="0" rx="14.5" ry="6.4" fill="#fff"/><ellipse cy="12" rx="7.5" ry="5.4" fill="#fff"/><circle cy="-7" r="5.6" fill="#fff" stroke="#0a0e1c" stroke-width="1.6"/>`;
  const dial = (g) => `<div class="dl"><svg viewBox="-52 -52 104 104"><circle r="47" fill="rgba(7,10,22,.72)" stroke="rgba(255,255,255,.22)" stroke-width="4"/><circle class="tl" r="47" fill="none" stroke="#fff" stroke-width="4" pathLength="100" stroke-dasharray="100" transform="rotate(-90)"/><path class="sf" fill="none" stroke-width="7"/><g class="b">${g}</g></svg><p></p></div>`;
  const DKEY = [["<kbd>↓</kbd><kbd>↑</kbd>", "<kbd>←</kbd><kbd>→</kbd>"], ["たてに引く", "よこに引く"], ["スティック上下", "スティック左右"]]; // キー・さわる・ゲームパッド

  class Hud {
    // o: { logo コース紹介の英字の題, title コースの名前, lap 周・区間のよび方, open 行って終わりのコースか }
    constructor(root, core, o = {}) {
      (this.root = root), (this.core = core), (this.c = {}), (this.o = { logo: "AMAAKARI GP", title: "雨あかり市", lap: "LAP", ...o });
      root.innerHTML = I.defs + `
      <div class="hud off" aria-hidden="true">
        <div class="its"><div class="slot b e"><div class="ic"></div><b class="n d"></b></div><div class="slot a e"><div class="ic"></div><b class="n d"></b></div><p class="nm tx" style="margin:0"></p></div>
        <div class="tr tx"><div class="tm d">0:00.00</div><div class="lt d"></div><canvas class="map"></canvas><div class="wh"></div></div>
        <div class="bl"><div class="pill lap"><i class="d" style="align-self:center;opacity:1">${this.o.lap}</i><b class="d v">1</b><i class="d of">/3</i></div><div class="pill coin" style="--c:var(--gold)"><div class="ic">${I.coin}</div><b class="d v">0</b></div></div>
        <div class="sp tx d"><span>0</span><small>km/h</small></div>
        <div class="rk"><b class="d">8</b><i class="tx">位</i></div>
        <div class="wn" hidden>${I.warn}<div class="ic"></div></div>
        <div class="wrg tx" hidden>逆走しています</div>
        <div class="tk tx off">${dial(SIDE)}<b></b>${dial(TOP)}</div>
      </div>
      <div class="lb off"></div><div class="ct off tx"><div class="d">${this.o.logo}</div><h2>${this.o.title}</h2><p>3周・8人</p></div><div class="skip tx" hidden></div>
      <div class="big"></div><div class="tn"></div><div class="ban"></div><div class="ts tx"></div><div class="hint tx off"></div><div class="pf" hidden></div>`;
      const q = (s) => root.querySelector(s);
      this.e = { hud: q(".hud"), a: q(".slot.a"), b: q(".slot.b"), nm: q(".nm"), tm: q(".tm"), lt: q(".lt"), map: q(".map"), wh: q(".wh"), lapP: q(".lap"), lap: q(".lap .v"), of: q(".lap .of"), coinP: q(".coin"), coin: q(".coin .v"), sp: q(".sp span"), rk: q(".rk"), rkb: q(".rk b"), wn: q(".wn"), wni: q(".wn .ic"), wrg: q(".wrg"), lb: q(".lb"), ct: q(".ct"), ctp: q(".ct p"), skip: q(".skip"), big: q(".big"), ban: q(".ban"), ts: q(".ts"), hint: q(".hint"), pf: q(".pf"), tn: q(".tn"), tk: q(".tk"), tkc: q(".tk > b"), dl: [...root.querySelectorAll(".dl")].map((d) => ({ d, tl: d.querySelector(".tl"), sf: d.querySelector(".sf"), b: d.querySelector(".b"), k: d.querySelector("p") })) };
      this.seen = {};
    }
    // 変わったときだけ書きかえる
    put(k, v, f) { if (this.c[k] !== v) (this.c[k] = v), f(v); }
    show(on) { this.put("show", on, () => this.e.hud.classList.toggle("off", !on)); }
    cine(on, sub, skip) { this.put("cine", on, () => { this.e.lb.classList.toggle("off", !on), this.e.ct.classList.toggle("off", !on), (this.e.skip.hidden = !on || !skip); if (sub) this.e.ctp.textContent = sub; if (skip) this.e.skip.innerHTML = skip; }); }
    // 大きな文字。stay: 消さずに残す
    say(t, o = {}) { this.e.big.innerHTML = t ? `<span class="${/[^\x00-\x7f]/.test(t) ? "jp" : "d"}${o.stay ? " stay" : ""}" style="--gl:${o.c || "rgba(65,228,255,.75)"}">${t}</span>` : ""; }
    banner(t) { this.e.ban.innerHTML = t ? `<span>${t}</span>` : ""; }
    toast(t, c) { this.e.ts.innerHTML = t ? `<span style="--gl:${c || "#fff"}">${t}</span>` : ""; }
    // 技の名前と、着地の結果。kind: 0 回っている間 / 1 着地成功 / 2 完ぺき / 3 着地ミス
    trick(t, sub = "", kind = 0) { this.e.tn.innerHTML = t ? `<span class="k${kind}" style="--fs:${Math.min(4.6, 64 / t.length).toFixed(1)}">${t}${sub ? `<small>${sub}</small>` : ""}</span>` : ""; }
    // 空中の向きの目もり。q: kt_ptr(51)の16個(kart/src/scene.cpp の Q) how: 操作の種類(0 キー / 1 さわる / 2 ゲームパッド)
    dials(q, how) {
      const E = this.e, on = q[0] > 0;
      this.put("tk", on, () => E.tk.classList.toggle("off", !on));
      if (!on) return void (this.airL = 0);
      if (!this.airL) this.airL = Math.max(0.4, q[4]); // 飛び始めに、あと何秒で着地するか
      this.put("tkk", how, () => E.dl.forEach((d, i) => (d.k.innerHTML = DKEY[how][i])));
      const c = q[13];
      this.put("tkc", c, () => { E.tkc.textContent = c ? "はなす!" : ""; });
      for (let i = 0; i < 2; i++) {
        const d = E.dl[i], a = q[1 + i], s = q[14 + i], ok = Math.abs(a) < s && (i || q[12] !== 2 || q[11] < 1);
        this.put("sf" + i, s, () => { const X = Math.sin(s) * 39, Y = -Math.cos(s) * 39; d.sf.setAttribute("d", `M${-X} ${Y}A39 39 0 0 1 ${X} ${Y}`); });
        this.put("ok" + i, ok, () => d.d.classList.toggle("ok", ok));
        d.b.setAttribute("transform", `rotate(${((-a * 180) / Math.PI).toFixed(1)}) scale(1,${i ? 1 : Math.max(0.25, Math.cos(q[3])).toFixed(2)})`);
        d.tl.setAttribute("stroke-dashoffset", (100 * (1 - clamp(q[4] / this.airL, 0, 1))).toFixed(1));
      }
    }
    hints(h) { if (h) this.e.hint.innerHTML = h; this.e.hint.classList.toggle("off", !h); }
    reset() { this.c = {}, this.say(""), this.banner(""), this.toast(""), this.trick(""), this.e.tk.classList.add("off"), this.e.nm.classList.remove("on"), (this.e.lt.textContent = ""), this.e.rk.classList.remove("up", "dn"), (this.roulI = 0), (this.nmT = 0), (this.lapN = 0); }
    icon(slot, k, it, n) {
      this.put(k, it * 10 + n, () => { slot.classList.toggle("e", !it), (slot.firstElementChild.innerHTML = it ? I.items[it] : ""), (slot.children[1].textContent = n > 1 ? "×" + n : ""); });
    }
    // 毎コマ。v: VIEW rc: 選手8人の数字
    race(v, rc, dt, au) {
      const E = this.e, F = Math.floor;
      // アイテム(引いている間は、絵がくるくる変わる)
      const roul = v[37], rs = v[38];
      for (let s = 0; s < 2; s++) {
        const sl = s ? E.b : E.a;
        if (roul > 0 && rs === s) {
          const step = roul > 0.8 ? 0.07 : 0.13;
          this.roulT = (this.roulT || 0) - dt;
          if (this.roulT <= 0) (this.roulT = step), (this.roulI = (this.roulI % 15) + 1), au?.play("TICK", { g: 0.16, r: 0.92 + (this.roulI % 4) * 0.08, rev: 0 });
          this.icon(sl, "it" + s, [1, 6, 5, 3, 11, 15, 8, 10, 2, 9, 12, 7, 4, 13, 14][this.roulI % 15], 1);
        } else this.icon(sl, "it" + s, v[33 + s], v[35 + s]);
      }
      if (this.nmT > 0 && (this.nmT -= dt) <= 0) E.nm.classList.remove("on");
      this.put("coin", v[29], (n) => { E.coin.textContent = n; E.coinP.classList.remove("pop"), void E.coinP.offsetWidth, E.coinP.classList.add("pop"); });
      const lap = clamp(v[31] + 1, 1, v[32]);
      this.put("lap", lap * 10 + v[32], () => { E.lap.textContent = lap; E.of.textContent = "/" + v[32]; E.lapP.classList.toggle("hot", lap === v[32] && v[32] > 1); });
      this.put("sp", Math.round(Math.abs(v[28])), (n) => (E.sp.textContent = n));
      this.put("tm", v[51] ? time(v[52]) : time(v[26]), (t) => (E.tm.textContent = t));
      this.put("rk", v[30], (n) => { const o = this.rk0; E.rkb.textContent = n + 1; E.rk.style.setProperty("--rc", RC[n]); if (o !== undefined && o !== n) E.rk.classList.remove("up", "dn"), void E.rk.offsetWidth, E.rk.classList.add(n < o ? "up" : "dn"); this.rk0 = n; });
      const w = v[47] > 0;
      this.put("wn", w ? v[48] : 0, (k) => { E.wn.hidden = !k; E.wn.classList.toggle("on", !!k); if (k) E.wni.innerHTML = I.items[k]; });
      this.put("wrg", v[49] > 0.8 && !v[51], (on) => (E.wrg.hidden = !on));
      this.map(rc);
    }
    got(it, slot) { // アイテムが決まった
      const s = slot ? this.e.b : this.e.a;
      s.classList.remove("got"), void s.offsetWidth, s.classList.add("got"), setTimeout(() => s.classList.remove("got"), 700);
      this.e.nm.innerHTML = I.names[it] + (this.seen[it] ? "" : `<small>${I.tips[it]}</small>`), this.e.nm.classList.add("on"), (this.nmT = this.seen[it] ? 1.6 : 3.4), (this.seen[it] = 1);
    }
    where(t) { this.put("wh", t, () => (this.e.wh.textContent = t)); }
    lapTime(t, best) { this.e.lt.textContent = this.o.lap + " " + time(t) + (best ? " BEST" : ""), (this.e.lt.style.color = best ? "#ffe36a" : ""); }
    // コースの地図。線は1回だけ描いておき、毎コマは点だけ
    mapInit() {
      const x = this.core.x, n = x.kt_num(9), s = new Float32Array(x.memory.buffer, x.kt_ptr(9), n * 19), P = [];
      let a = 1e9, b = 1e9, c = -1e9, d = -1e9;
      for (let i = 0; i < n; i += 3) { const X = s[i * 19], Z = s[i * 19 + 2]; P.push([X, Z]), (a = Math.min(a, X)), (c = Math.max(c, X)), (b = Math.min(b, Z)), (d = Math.max(d, Z)); }
      const cv = this.e.map, dpr = Math.min(window.devicePixelRatio || 1, 2), W = Math.max(60, Math.round(cv.clientWidth * dpr)) || 220;
      cv.width = cv.height = W;
      const k = (W * 0.86) / Math.max(c - a, d - b), ox = W / 2 - ((a + c) / 2) * k, oy = W / 2 - ((b + d) / 2) * k;
      this.mp = { k, ox, oy, W, base: document.createElement("canvas") };
      const B = this.mp.base, g = B.getContext("2d");
      B.width = B.height = W;
      const path = () => { g.beginPath(), P.forEach(([X, Z], i) => (i ? g.lineTo(X * k + ox, Z * k + oy) : g.moveTo(X * k + ox, Z * k + oy))), this.o.open || g.closePath(); };
      (g.lineJoin = "round"), path(), (g.strokeStyle = "rgba(6,9,20,.78)"), (g.lineWidth = W * 0.062), g.stroke(), path(), (g.strokeStyle = "#eaf4ff"), (g.lineWidth = W * 0.03), g.stroke();
      // スタートの線
      const bar = (i, c) => { const o = clamp(i, 0, n - 1) * 19, X = s[o] * k + ox, Y = s[o + 2] * k + oy, rx = s[o + 6], rz = s[o + 8], q = W * 0.035; g.beginPath(), g.moveTo(X - rx * q, Y - rz * q), g.lineTo(X + rx * q, Y + rz * q), (g.strokeStyle = c), (g.lineWidth = W * 0.022), g.stroke(); };
      if (this.o.open) bar(Math.round(x.kt_f(1)), "#41e4ff"), bar(Math.round(x.kt_f(2)), "#ff3d7a");
      else bar(this.startI(), "#ff3d7a");
      this.mg = cv.getContext("2d");
    }
    startI() { const x = this.core.x, n = x.kt_num(9), L = this.trackLen || n; return Math.round(((this.startS || 0) / L) * n) % n; }
    map(rc) {
      const m = this.mp, g = this.mg;
      if (!m) return;
      g.clearRect(0, 0, m.W, m.W), g.drawImage(m.base, 0, 0);
      for (let j = 7; j >= 0; j--) {
        const o = j * 16, X = rc[o] * m.k + m.ox, Y = rc[o + 2] * m.k + m.oy, me = j === 0, r = m.W * (me ? 0.046 : 0.032);
        g.beginPath(), g.arc(X, Y, r, 0, 7), (g.fillStyle = RIDERS[rc[o + 10]][1]), g.fill(), (g.lineWidth = m.W * (me ? 0.014 : 0.009)), (g.strokeStyle = me ? "#fff" : "#0a0e1c"), g.stroke();
      }
    }
    perf(t) { (this.e.pf.hidden = !t), t && (this.e.pf.textContent = t); }

    // ---------- 読みこみ ----------
    loading() {
      const d = el(`<div class="scr ld"><p class="logo d">${this.o.logo.replace(/ (\S+)$/, " <em>$1</em>")}</p><div class="bar"><i></i></div><p>読みこみ中</p></div>`), i = d.querySelector("i"), p = d.lastElementChild;
      this.root.append(d);
      return { set: (f, t) => { i.style.width = Math.round(f * 100) + "%"; if (t) p.textContent = t; }, done: () => { d.classList.add("off"), setTimeout(() => d.remove(), 700); } };
    }
    error(h) { this.root.append(el(`<div class="err"><p>${h}<br><br><a href="index.html">← アプリにもどる</a>　<a href="race.html">もう一度ためす</a></p></div>`)); }

    // ---------- はじめの画面 ----------
    // s: { course, look, bike, cls } cb: { change(k), start(), opts(), more()(本物の街の、道のりなどを選ぶ画面へ) }
    menu(s, cb) {
      const bs = BIKES.map((b) => b[2]), lo = STATS.map((_, i) => Math.min(...bs.map((b) => b[i]))), hi = STATS.map((_, i) => Math.max(...bs.map((b) => b[i])));
      const d = el(`<div class="scr mn"><a class="back tx" href="index.html">← アプリにもどる</a><div class="in">
        <p class="logo d">AMAAKARI <em>GP</em></p><p class="lsub">雨あかりグランプリ</p>
        <section class="row" data-k="course"><h3>コース<span class="note"></span></h3><div class="seg">${COURSES.map((c, i) => `<button type="button" data-v="${i}">${c[0]}</button>`).join("")}</div></section>
        <section class="row" data-k="look"><h3>乗り手</h3><p class="note gr">ガレージの自転車と乗り手で走ります</p><div class="pk"><span class="nmv"></span><div class="dots">${RIDERS.map((r, i) => `<button type="button" data-v="${i}" style="--c:${r[1]}" aria-label="${r[0]}"></button>`).join("")}</div></div></section>
        <section class="row" data-k="bike"><h3>自転車<span class="note"></span></h3><div class="seg s">${BIKES.map((b, i) => `<button type="button" data-v="${i}">${b[0]}</button>`).join("")}</div><div class="bars">${STATS.map((t) => `<div>${t}<u></u></div>`).join("")}</div></section>
        <section class="row" data-k="cls"><h3>つよさ<span class="note"></span></h3><div class="seg">${CLS.map((c, i) => `<button type="button" data-v="${i}">${c[0]}</button>`).join("")}</div></section>
        <div class="acts"><button type="button" class="go" data-k="go">スタート</button><button type="button" class="sb" data-k="opts">操作と設定</button><button type="button" class="sb" data-k="more">道のりなど</button></div>
      </div><div class="foot tx"></div></div>`);
      const rows = ["course", "look", "bike", "cls", "go", "opts", "more"], N = { course: COURSES.length, look: 8, bike: 5, cls: 3 };
      let f = rows.indexOf("go");
      const R = (k) => d.querySelector(`[data-k="${k}"]`);
      const draw = () => {
        const own = s.course === 0;
        for (const k of ["course", "look", "bike", "cls"]) R(k).querySelectorAll("[data-v]").forEach((b) => { const on = +b.dataset.v === s[k]; b.classList.toggle("on", on), b.setAttribute("aria-pressed", on); });
        // 本物の街とマグマの谷では、乗り手はガレージのもの。道のりを選べるのは、本物の街だけ
        (R("look").querySelector(".pk").hidden = !own), (R("look").querySelector(".gr").hidden = own), (R("more").hidden = s.course !== 1);
        if ((!own && rows[f] === "look") || (s.course !== 1 && rows[f] === "more")) f = rows.indexOf("go");
        R("course").querySelector(".note").textContent = COURSES[s.course][1], (R("look").querySelector(".nmv").textContent = RIDERS[s.look][0]), (R("bike").querySelector(".note").textContent = BIKES[s.bike][1]), (R("cls").querySelector(".note").textContent = CLS[s.cls][1]);
        const b = BIKES[s.bike][2];
        R("bike").querySelectorAll("u").forEach((u, i) => u.style.setProperty("--v", Math.round(20 + (80 * (b[i] - lo[i])) / (hi[i] - lo[i])) + "%"));
        rows.forEach((k, i) => R(k).classList.toggle("on", i === f));
        const t = cb.best?.(s);
        d.querySelector(".foot").innerHTML = t ? `${CLS[s.cls][0]}の自己ベスト <span class="d">${time(t.t)}</span>` : "まだ記録がありません";
      };
      const set = (k, v) => { if (s[k] === v) return; s[k] = v; cb.change(k), draw(); };
      d.addEventListener("click", (e) => {
        const b = e.target.closest("button"), sec = e.target.closest("[data-k]");
        if (!b || !sec) return;
        const k = sec.dataset.k;
        f = rows.indexOf(k);
        if (k === "go") return cb.start();
        if (k === "opts") return cb.opts();
        if (k === "more") return cb.more();
        cb.ui("UI"), set(k, +b.dataset.v), draw();
      });
      const nav = (a) => {
        const k = rows[f], ac = s.course === 1 ? ["go", "opts", "more"] : ["go", "opts"], up = ["course", ...(s.course === 0 ? ["look"] : []), "bike", "cls", "go"], st = a === "up" || a === "left" ? -1 : 1, j = ac.indexOf(k);
        if (a === "ok") return k === "opts" ? cb.opts() : k === "more" ? cb.more() : cb.start();
        if (a === "back") return;
        cb.ui("UI");
        if (a === "up" || a === "down") f = rows.indexOf(up[(up.indexOf(j >= 0 ? "go" : k) + st + up.length) % up.length]);
        else if (j >= 0) f = rows.indexOf(ac[(j + st + ac.length) % ac.length]);
        else return set(k, (s[k] + st + N[k]) % N[k]);
        draw();
      };
      draw(), this.root.append(d);
      return { nav, draw, close: () => d.remove(), el: d };
    }

    // ---------- 結果 ----------
    results(cb) {
      const d = el(`<div class="scr rs"><div class="in"><h2></h2><div class="ls" style="display:grid;gap:calc(var(--u)*.5)"></div><div class="acts"><button type="button" class="go on" data-a="again">もう一度</button><button type="button" class="sb" data-a="menu">コースと自転車を選ぶ</button></div></div></div>`);
      let f = 0, key = "";
      const bs = [...d.querySelectorAll("[data-a]")], hi = () => bs.forEach((b, i) => b.classList.toggle("on", i === f));
      d.addEventListener("click", (e) => { const b = e.target.closest("[data-a]"); if (b) cb[b.dataset.a](); });
      this.root.append(d);
      return {
        // rows: [{ rank, look, bike, fin, t }](順位の順)。me: 自分の行の番号
        set: (rows, me, head) => {
          const k = JSON.stringify(rows) + head;
          if (k === key) return;
          const first = !key;
          key = k;
          d.querySelector("h2").innerHTML = head;
          d.querySelector(".ls").innerHTML = rows.map((r, i) => `<div class="rr${i === me ? " me" : ""}" style="${first ? `animation-delay:${i * 0.05}s` : "animation:none"}"><span class="d">${i + 1}</span><span class="c" style="--c:${RIDERS[r.look][1]}"></span><span>${r.name || RIDERS[r.look][0]}</span><span class="bk">${BIKES[r.bike][0]}</span><span class="t d">${r.fin ? time(r.t) : "走行中"}</span></div>`).join("");
        },
        nav: (a) => { if (a === "left" || a === "right" || a === "up" || a === "down") (f ^= 1), cb.ui("UI"), hi(); else if (a === "ok") cb[bs[f].dataset.a](); else if (a === "back") cb.menu(); },
        close: () => d.remove(),
      };
    }

    // ---------- ひと休み・操作と設定 ----------
    // race: レース中なら true。o: 設定の値 cb: { resume, again, menu, set(k, v) } extra: コースごとの設定 [{ k: 名前, t: 見出し, a: [[値, 文], …] }]
    pause(race, o, cb, extra = []) {
      const sw = (k, t, a) => `<span>${t}</span><div class="seg" data-o="${k}">${a.map(([v, n]) => `<button type="button" data-v="${v}">${n}</button>`).join("")}</div>`;
      const d = el(`<div class="scr ps"><div class="in"><h2>${race ? "ひと休み" : "操作と設定"}</h2>
        <div class="acts">${race ? `<button type="button" class="go on" data-a="resume">つづける</button><button type="button" class="sb" data-a="again">はじめから</button><button type="button" class="sb" data-a="menu">やめる</button>` : `<button type="button" class="go on" data-a="resume">とじる</button>`}</div>
        <div class="two"><div class="opt"><span>曲の大きさ</span><input type="range" min="0" max="100" data-o="music" aria-label="曲の大きさ"><span>音の大きさ</span><input type="range" min="0" max="100" data-o="sfx" aria-label="効果音の大きさ">
        ${sw("auto", "自動でこぐ", [[0, "切"], [1, "入"]])}${sw("assist", "壁をよける手伝い", [[0, "切"], [1, "入"]])}${extra.map((e) => sw(e.k, e.t, e.a)).join("")}${this.o.open ? "" : sw("res", "絵の細かさ", [[0, "自動"], [1, "いちばん細かく"], [0.7, "ふつう"], [0.5, "軽く"]])}${sw("perf", "性能を表示", [[0, "切"], [1, "入"]])}</div>
        <div class="keys"><div><kbd>↑</kbd><kbd>W</kbd>こぐ</div><div><kbd>←</kbd><kbd>→</kbd>曲がる</div><div><kbd>Space</kbd><kbd>Shift</kbd>跳ねる・曲がりながら押し続けてドリフト</div><div><kbd>↓</kbd><kbd>S</kbd>ブレーキ</div><div><kbd>E</kbd>アイテム(押し続けると、うしろに持つ)</div><div><kbd>R</kbd>アイテムを逆向きに使う</div><div><kbd>↓</kbd><kbd>↑</kbd><kbd>←</kbd><kbd>→</kbd><kbd>Space</kbd>ジャンプ中は、車体を回す</div><div><kbd>Q</kbd>うしろを見る</div>${this.o.open ? "<div><kbd>V</kbd>視点を変える</div>" : ""}<div><kbd>Esc</kbd><kbd>P</kbd>ひと休み</div></div></div>
        <p class="note">ドリフトを長くつづけるほど、火花が 青 → だいだい → 桃色 と変わり、放したときのダッシュが伸びます。ジャンプ台から飛んだら、↓ を押している間は後ろへ、↑ を押し直すと前へ、← → で横へ回り、Space で車体を寝かせます。まっすぐに戻して着地すると加速し、向きがずれたままだと転びます。スタートは「2」が出た直後にこぎはじめるとロケットスタートです。ゲームパッドも使えます(A こぐ・R ドリフト・L アイテム)。</p><p class="note" style="opacity:.6">${KT.VER ? "版 " + KT.VER.replace("?v=", "") : ""}</p>
      </div></div>`);
      const draw = () => { d.querySelectorAll(".seg[data-o]").forEach((s) => s.querySelectorAll("button").forEach((b) => b.classList.toggle("on", +b.dataset.v === +o[s.dataset.o]))); d.querySelectorAll("input").forEach((i) => (i.value = Math.round(o[i.dataset.o] * 100))); };
      let f = 0;
      const bs = [...d.querySelectorAll("[data-a]")], hi = () => bs.forEach((b, i) => b.classList.toggle("on", i === f));
      d.addEventListener("click", (e) => {
        const a = e.target.closest("[data-a]"), b = e.target.closest(".seg button");
        if (a) return cb[a.dataset.a]();
        if (b) (o[b.parentNode.dataset.o] = +b.dataset.v), cb.set(b.parentNode.dataset.o, +b.dataset.v), cb.ui("UI"), draw();
      });
      d.addEventListener("input", (e) => { const k = e.target.dataset.o; if (k) (o[k] = e.target.value / 100), cb.set(k, o[k]); });
      draw(), this.root.append(d);
      return { nav: (a) => { if (a === "left" || a === "right") (f = (f + (a === "left" ? -1 : 1) + bs.length) % bs.length), cb.ui("UI"), hi(); else if (a === "ok") cb[bs[f].dataset.a](); else if (a === "back") cb.resume(); }, close: () => d.remove(), draw };
    }

    // ---------- さわって遊ぶとき ----------
    touch(inp, pause) {
      const d = el(`<div class="tc"><div class="st"></div><div class="kn"></div><button type="button" class="br">ブレーキ</button><button type="button" class="im">アイテム</button><button type="button" class="dr">ドリフト</button><button type="button" class="pz" aria-label="ひと休み">II</button></div>`), st = d.querySelector(".st"), kn = d.querySelector(".kn");
      let id = null, x0 = 0;
      const pitch = (y) => { inp.ty = y; const q = y - (inp.ty0 ?? y); inp.touchPitch = q > 34 ? 16 : q < -34 ? 128 : 0; }; // 空中では、上下に引くと前後に回る(16 後ろへ・128 前へ)
      st.addEventListener("pointerdown", (e) => { (id = e.pointerId), (x0 = e.clientX), (inp.ty0 = e.clientY), pitch(e.clientY), st.setPointerCapture(id), (kn.style.opacity = 1), (kn.style.transform = `translate(${e.clientX}px,${e.clientY}px)`); });
      st.addEventListener("pointermove", (e) => { if (e.pointerId !== id) return; inp.touchSteer = clamp((e.clientX - x0) / 52, -1, 1), pitch(e.clientY), (kn.style.transform = `translate(${x0 + inp.touchSteer * 52}px,${e.clientY}px)`); });
      const up = (e) => { if (e.pointerId !== id) return; (id = null), (inp.touchSteer = 0), (inp.touchPitch = 0), (kn.style.opacity = 0); };
      st.addEventListener("pointerup", up), st.addEventListener("pointercancel", up);
      for (const [c, b] of [[".dr", 4], [".im", 8], [".br", 2]]) { const q = d.querySelector(c), off = () => { inp.touch &= ~b, q.classList.remove("on"); }; q.addEventListener("pointerdown", (e) => { q.setPointerCapture(e.pointerId), (inp.touch |= b), (inp.tap |= b), q.classList.add("on"); }), q.addEventListener("pointerup", off), q.addEventListener("pointercancel", off); }
      d.querySelector(".pz").addEventListener("click", pause);
      this.root.insertBefore(d, this.e.pf), document.body.classList.add("touch");
      return d;
    }
  }
  KT.Hud = Hud;
})();
