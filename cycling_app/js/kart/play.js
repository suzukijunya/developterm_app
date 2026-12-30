// カートレースの、どのコースでも同じ部分: 操作(キー・ゲームパッド・画面のボタン)・設定・レース中の知らせ・ひと休み・結果。
// race.html(雨あかり市。js/kart/main.js)と street.html(本物の街・マグマの谷。js/kart/street.js)が使う。走りの計算は C++(core.wasm)
(() => {
  const KT = (window.KT ||= {}), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const B = (KT.B = { GAS: 1, BRAKE: 2, DRIFT: 4, ITEM: 8, BACK: 16, UP: 32, LOOK: 64, FWD: 128 });
  const store = (KT.store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } });
  window.addEventListener("error", (e) => (KT.errors ||= []).push(String(e.message))), window.addEventListener("unhandledrejection", (e) => (KT.errors ||= []).push(String(e.reason?.stack || e.reason)));

  // 覚えておく設定と、はじめの画面で選んだもの(コース 0 雨あかり市・1 本物の街・2 マグマの谷)
  KT.loadOpts = () => ({ music: 0.8, sfx: 0.9, auto: matchMedia("(pointer: coarse)").matches ? 1 : 0, assist: 0, res: 0, perf: 0, ...store.get("kart_opts", {}) });
  KT.loadSel = () => {
    const s = { course: 0, look: 0, bike: 2, cls: 1, ...store.get("kart_sel", {}) };
    for (const [k, n] of [["course", 3], ["look", 8], ["bike", 5], ["cls", 3]]) s[k] = clamp(s[k] | 0, 0, n - 1);
    return s;
  };
  KT.saveSel = (s) => store.set("kart_sel", { course: s.course, look: s.look, bike: s.bike, cls: s.cls });
  // 自己ベストの名前。本物の街は、道のりの長さごとに分ける(js/kart/street.js が、走った道の長さを覚えておく)
  KT.bestKey = (s) => ["n", "city", "magma"][s.course] + s.cls + (s.course === 1 ? store.get("kart_city", "") : "");
  KT.best = () => store.get("kart_best", {});

  // C++ の芯(core.wasm)を動かす
  KT.loadCore = async (url) => {
    const r = await fetch(url), module = await WebAssembly.compile(await r.arrayBuffer()), imp = {};
    for (const i of WebAssembly.Module.imports(module)) (imp[i.module] ??= {})[i.name] = () => 0;
    const x = (await WebAssembly.instantiate(module, imp)).exports;
    x._initialize();
    return { x, module };
  };

  const KEYS = { ArrowUp: B.GAS | B.FWD, KeyW: B.GAS | B.FWD, ArrowDown: B.BRAKE | B.BACK, KeyS: B.BRAKE | B.BACK, Space: B.DRIFT, ShiftLeft: B.DRIFT, ShiftRight: B.DRIFT, KeyX: B.DRIFT, KeyC: B.DRIFT, KeyE: B.ITEM, KeyZ: B.ITEM, KeyL: B.ITEM, Enter: B.ITEM, KeyR: B.ITEM | B.BACK | B.UP, KeyQ: B.LOOK };
  const NAV = { ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down", ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right", Enter: "ok", Space: "ok", Escape: "back", Backspace: "back" };
  const HINT = `<span><kbd>↑</kbd>こぐ</span><span><kbd>←</kbd><kbd>→</kbd>曲がる</span><span><kbd>Space</kbd>跳ねる・ドリフト</span><span><kbd>E</kbd>アイテム</span>`;
  // 空中の技の名前。f: 前後に何回(後ろへが +) s: 横に何回 w: 寝かせた回数
  const trickName = (f, s, w) => [f && ["", "ダブル", "トリプル"][Math.min(2, Math.abs(f) - 1)] + (f > 0 ? "バックフリップ" : "フロントフリップ"), s && `${Math.abs(s) * 360}スピン`, w && (w > 1 ? `ウィップ×${w}` : "ウィップ")].filter(Boolean).join(" + ");
  const MISS = ["前後の向きが ずれていた", "横の向きが ずれていた", "寝かせたまま 着地した"];

  // o: { x, hud, au, G, opt, sel, laps, intro(字幕の文), lapText(n) 途中の知らせ, lastText 最後の区間の知らせ, timeText(t) 結果の時間の文, lapBest(1周の自己ベストも覚えるか),
  //      again(はじめから), menu(コース選びへ), set(k, v)(設定が変わった), hold(on)(ひと休み。画面側で止めるもの), key(e)(そのほかのキー。使ったら true) }
  KT.Play = class {
    constructor(o) {
      for (const k of ["x", "hud", "au", "G", "opt", "sel", "laps"]) this[k] = o[k];
      (this.o = o), (this.ev = 0), (this.rep = 0);
      this.inp = { down: {}, tap: 0, touch: 0, touchSteer: 0, touchPitch: 0, padBtn: 0, padSteer: 0, padWas: {} };
      this.flew = store.get("kart_fly", 0); // これまでに飛んだ回数(はじめの数回だけ、技のやり方を出す)
      this.listen();
    }
    mem() { const b = this.x.memory.buffer; if (this.buf !== b) (this.buf = b), (this.f32 = new Float32Array(b)), (this.i32 = new Int32Array(b)); }
    view() { this.mem(); const o = this.x.kt_ptr(30) >> 2; return this.f32.subarray(o, o + 64); }
    racers() { this.mem(); const o = this.x.kt_ptr(31) >> 2; return this.f32.subarray(o, o + 128); }
    trick() { this.mem(); const o = this.x.kt_ptr(51) >> 2; return this.f32.subarray(o, o + 16); } // 空中の技の数字(kart/src/scene.cpp の Q)
    screen() { const G = this.G; return G.pause || G.res || G.menu; }

    // ---------- 操作 ----------
    steer() { const d = this.inp.down; return clamp((d.ArrowRight || d.KeyD ? 1 : 0) - (d.ArrowLeft || d.KeyA ? 1 : 0) + this.inp.touchSteer + this.inp.padSteer, -1, 1); }
    buttons() { const i = this.inp; let b = i.touch | i.padBtn | i.tap; for (const k in i.down) if (i.down[k]) b |= KEYS[k] || 0; if (i.touchPitch && this.view()[57]) b |= i.touchPitch; i.tap = 0; return b; }
    letGo() { const i = this.inp; (i.down = {}), (i.tap = 0), (i.touch = 0), (i.touchSteer = 0), (i.touchPitch = 0); }
    // ゲームパッド(標準の並び)
    pad() {
      const inp = this.inp;
      let g = null;
      try { for (const p of navigator.getGamepads?.() || []) if (p && p.connected && p.mapping === "standard") { g = p; break; } } catch (e) {}
      (inp.padBtn = 0), (inp.padSteer = 0);
      if (!g) return;
      this.usePad ||= g.buttons.some((q) => q.pressed);
      const on = (i) => g.buttons[i]?.pressed || g.buttons[i]?.value > 0.4, ax = g.axes[0] || 0, ay = g.axes[1] || 0, dz = (v) => (Math.abs(v) < 0.14 ? 0 : (Math.sign(v) * (Math.abs(v) - 0.14)) / 0.86);
      inp.padSteer = clamp(dz(ax) * 1.15 + (on(15) ? 1 : 0) - (on(14) ? 1 : 0), -1, 1);
      let b = 0;
      if (on(0) || on(1)) b |= B.GAS;
      if (on(2)) b |= B.BRAKE;
      if (on(3)) b |= B.LOOK;
      if (on(5) || on(7)) b |= B.DRIFT;
      if (on(4) || on(6)) b |= B.ITEM;
      if (ay > 0.5 || on(13)) b |= B.BACK;
      if (ay < -0.5 || on(12)) b |= B.UP;
      inp.padBtn = b;
      const now = { up: ay < -0.5 || on(12), down: ay > 0.5 || on(13), left: ax < -0.5 || on(14), right: ax > 0.5 || on(15), ok: on(0), back: on(1), start: on(9) }, t = performance.now();
      for (const k in now) {
        const was = inp.padWas[k];
        if (now[k] && (!was || (k.length > 2 && k !== "back" && k !== "start" && t > this.rep))) (this.rep = t + (was ? 130 : 380)), k === "start" ? this.menuKey("start") : this.screen() && this.menuKey(k);
        inp.padWas[k] = now[k];
      }
      if (b && this.G.mode === "race") this.au?.unlock();
    }
    menuKey(a) {
      const G = this.G;
      if (a === "start") { if (G.pause) this.menuKey("back"); else if (G.mode === "race" && !G.res) this.pause(); else if (G.menu) this.menuKey("ok"); return; }
      (G.pause || G.res || G.menu)?.nav(a);
    }
    listen() {
      const G = this.G, inp = this.inp, busy = (e) => /^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName || "") && !e.target.closest?.("#ui");
      addEventListener("keydown", (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey || busy(e)) return;
        this.au?.unlock();
        if (G.mode === "load") return;
        const S = this.screen(), k = e.code;
        if (S) { const a = k === "KeyP" ? "back" : NAV[k]; if (a && !(e.target.type === "range" && /left|right/.test(a))) e.preventDefault(), (!e.repeat || /up|down|left|right/.test(a)) && this.menuKey(a); return; }
        if (k === "Escape" || k === "KeyP") return e.preventDefault(), this.pause();
        if (KEYS[k] || /^Arrow|^Key[AD]$/.test(k)) { e.preventDefault(); if (!e.repeat) (inp.down[k] = 1), (inp.tap |= KEYS[k] || 0); }
        else if (!e.repeat && this.o.key?.(k)) e.preventDefault();
      });
      addEventListener("keyup", (e) => { inp.down[e.code] = 0; });
      addEventListener("blur", () => this.letGo());
      // 別の画面へ移ったら、レースはひと休み。はじめの画面と結果の画面では、音だけ止める
      document.addEventListener("visibilitychange", () => { if (document.hidden && G.mode === "race" && G.ph < 3) this.pause(); if (!G.hold) this.au?.hold(document.hidden); });
      addEventListener("pointerdown", (e) => {
        this.au?.unlock();
        if (G.mode === "race" && G.ph === 0 && !this.screen()) this.x.kt_skip(1);
        if (e.pointerType === "touch" && G.mode !== "load") this.touchUI();
      });
      addEventListener("contextmenu", (e) => e.target.closest?.("#ui, #k, #ct-view") && e.preventDefault());
    }

    // さわって遊ぶための、ボタンと左の棒を出す
    touchUI() {
      const G = this.G;
      if (!G.tc) (G.tc = this.hud.touch(this.inp, () => this.pause())), (G.tc.hidden = G.mode !== "race"), (this.opt.auto = 1);
    }

    // ---------- レース ----------
    // 新しいレースを始めるとき(kt_start のあと)に呼ぶ
    begin(movie) {
      const G = this.G, hud = this.hud;
      (this.ev = this.x.kt_num(40)), hud.reset(), (hud.rk0 = undefined), (G.mode = "race"), (G.ph = -1), this.letGo(), (G.resT = 0), (G.rec = false), (G.lap0 = 0), (G.near = false);
      if (!movie) this.x.kt_skip(1);
      else this.au.music("intro");
      if (matchMedia("(pointer: coarse) and (hover: none)").matches) this.touchUI(); // スマホ: はじめから出す(キーの説明は出さない)
      if (G.tc) G.tc.hidden = false;
    }
    close() { const G = this.G; G.menu?.close(), G.pause?.close(), G.res?.close(), (G.menu = G.pause = G.res = null); }
    pause(settings) {
      const G = this.G, au = this.au, opt = this.opt;
      if (G.pause || (G.mode === "race" && G.ph >= 3 && !settings)) return;
      const inRace = G.mode === "race", hold = (on) => ((G.hold = on), this.o.hold?.(on));
      if (inRace) au.hold(true), hold(true);
      this.letGo();
      G.pause = this.hud.pause(inRace, opt, {
        ui: (n) => au.ui(n),
        resume: () => { G.pause.close(), (G.pause = null), hold(false), au.hold(false), this.letGo(); },
        again: () => { hold(false), this.o.again(); },
        menu: () => { hold(false), au.hold(false), au.music(null, { out: 0.2 }), this.o.menu(); },
        set: (k, v) => { store.set("kart_opts", opt); if (k === "music" || k === "sfx") au.volume({ [k]: v }); this.o.set?.(k, v); if (k === "perf" && !v) this.hud.perf(""); },
      }, this.o.extra?.(inRace));
    }
    // 走る長さ(スタートの線からゴールまで)
    total() { const x = this.x; return x.kt_f(2) > 0 ? x.kt_f(2) - x.kt_f(1) : this.laps * x.kt_f(0); }
    table(v, rc, over) {
      const o = [...Array(8).keys()].sort((a, b) => rc[a * 16 + 6] - rc[b * 16 + 6]), L = this.total();
      return { me: o.indexOf(0), rows: o.map((i) => { const q = i * 16, fin = rc[q + 8] > 0, left = L - rc[q + 5]; return { name: i || !this.sel.course ? "" : "あなた", look: rc[q + 10], bike: rc[q + 15], fin: fin || over, t: fin ? rc[q + 9] : v[26] + left / Math.max(8, rc[q + 11] || 18) }; }) };
    }
    results(v, rc) {
      const T = this.table(v, rc, v[24] === 4), me = T.rows[T.me], G = this.G, au = this.au;
      G.res ||= this.hud.results({ ui: (n) => au.ui(n), again: () => { au.ui("OK"), this.o.again(); }, menu: () => { au.ui("BACK"), this.o.menu(); } });
      G.res.set(T.rows, T.me, `<span><span class="d">${T.me + 1}</span>位</span><small>${this.o.timeText(KT.time(me.t))}${G.rec ? "　自己ベスト更新!" : ""}${this.o.lapBest ? `　最速の1周 ${KT.time(v[53])}` : ""}</small>`);
    }
    // C++ の中で起きた出来事
    events(v) {
      this.mem();
      const { x, hud, au, f32, i32 } = this, n = x.kt_num(40), o = x.kt_ptr(40) >> 2, E = KT.EV, G = this.G;
      if (n - this.ev > 64) this.ev = n - 64;
      for (; this.ev < n; this.ev++) {
        const a = o + (this.ev % 64) * 8, e = { t: i32[a], who: i32[a + 1], a: i32[a + 2], b: i32[a + 3], p: [f32[a + 4], f32[a + 5], f32[a + 6]], x: f32[a + 7] }, me = e.who === 0;
        au.event(e, v), this.o.event?.(e, v);
        if (e.t === E.COUNT) hud.say(String(e.a), { c: e.a === 1 ? "rgba(255,77,154,.9)" : "rgba(65,228,255,.85)" });
        else if (e.t === E.GO) hud.say("GO!", { c: "rgba(255,203,69,.95)" });
        else if (!me) { if (e.t === E.WIND) hud.toast("大むかい風!", "#a8c8ff"); continue; }
        else if (e.t === E.ITEM) hud.got(e.a, e.b);
        else if (e.t === E.FLY) this.fly();
        else if (e.t === E.TRICK) { if (e.b || e.a === 5) { const q = this.trick(); hud.trick(trickName(e.a < 3 ? (e.a === 1 ? e.b : -e.b) : q[8], e.a === 3 || e.a === 4 ? e.b : q[9], q[10] + (e.a === 5 ? 1 : 0)) + "!"); } }
        else if (e.t === E.STICK) { const q = this.trick(); hud.trick(e.a === 2 ? "完ぺき!" : "着地成功!", trickName(q[8], q[9], q[10]), e.a === 2 ? 2 : 1); }
        else if (e.t === E.CRASH) hud.trick("着地ミス!", MISS[e.a], 3);
        else if (e.t === E.STALL) hud.toast("早すぎた! ペダルが空回り", "#ff9a9a");
        else if (e.t === E.SLIP) hud.toast("スリップストリーム!", "#8ff0ff");
        else if (e.t === E.LAP) {
          const rc = this.racers(), t = v[26] - (G.lap0 || 0);
          hud.lapTime(t, this.o.lapBest && rc[14] > 0 && Math.abs(rc[14] - t) < 0.02 && e.a > 2), (G.lap0 = v[26]);
          if (e.b) hud.banner(this.o.lastText), au.music(null, { out: 0.2 }), au.play("FINAL", { g: 0.75 }), au.music("last", { at: 2.05 });
          else hud.toast(this.o.lapText(e.a), "#8ff0ff");
        } else if (e.t === E.FINISH) this.finish(v, e.a);
      }
    }
    // ジャンプ台から飛んだ
    fly() { const i = this.inp; this.flew++, store.set("kart_fly", this.flew), (i.ty0 = i.ty), (i.touchPitch = 0), this.hud.hints(""), (this.G.near = false); }
    // はじめの数回: 台が近づいたら、技のやり方を出す
    guide(v, rc) {
      const { x, hud, G } = this, n = x.kt_num(47), o = x.kt_ptr(47) >> 2, L = x.kt_f(2) > 0 ? 0 : x.kt_f(0);
      let on = false;
      for (let i = 0; i < n && !on; i++) { const a = o + i * 6; let q = this.f32[a] - rc[3]; if (L) q = ((q % L) + L) % L; on = q > -4 && q < Math.max(30, rc[11] * 1.9) && rc[4] > this.f32[a + 2] - 0.8 && rc[4] < this.f32[a + 3] + 0.8; }
      if (on && !G.near) hud.hints(`<span>${G.tc ? "飛んだら、左の棒を下へ引いて" : this.usePad ? "飛んだら、スティックを下へ倒して" : "飛んだら <kbd>↓</kbd> を押しつづけて"}1回転</span><span>「はなす!」が出たら放す</span>`);
      if (!on && G.near) hud.hints("");
      G.near = on;
    }
    finish(v, rank) {
      const { hud, au, G } = this, t = v[52] || v[26], k = KT.bestKey(this.sel), all = KT.best(), old = all[k];
      G.rec = !old || t < old.t;
      if (G.rec) (all[k] = { t, lap: v[53], rank: rank + 1 }), store.set("kart_best", all);
      hud.say(rank === 0 ? "優勝!" : "ゴール!", { stay: true, c: rank === 0 ? "rgba(255,203,69,.95)" : "rgba(65,228,255,.8)" }), hud.banner(""), hud.toast("");
      au.music(null, { out: 0.15 }), au.play(rank === 0 ? "WIN" : "GOAL", { g: 0.85, r: rank > 3 ? 0.94 : 1 }), au.music("menu", { at: 4.2, fade: 1.6 });
      if (G.tc) G.tc.hidden = true;
    }
    // 場面が変わったとき
    phase(p) {
      const { hud, G } = this;
      G.ph = p;
      if (p === 0) hud.show(false), hud.cine(true, this.o.intro(), G.tc ? "さわるととばせます" : "<kbd>Space</kbd> でとばす");
      if (p === 1) hud.cine(false), hud.show(true), hud.hints(G.tc ? "" : HINT), (G.hintOn = true), this.au.music("race", { at: 4 - KT.COUNT_SEC - 0.05, out: 0.5 }), (G.lap0 = 0);
      if (p === 2) hud.show(true);
      if (p === 3) (G.resT = 2.9), hud.hints("");
    }
    // 毎コマ(レース中)
    tick(v, rc, dt) {
      const { hud, G } = this;
      if (!G.then && v[24] !== G.ph) this.phase(v[24]);
      this.events(v);
      if (G.ph >= 1 && !G.res) hud.race(v, rc, dt, this.au), hud.dials(this.trick(), G.tc ? 1 : this.usePad ? 2 : 0);
      if (this.flew < 5 && G.ph === 2 && v[26] > 4 && !v[56]) this.guide(v, rc);
      if (v[26] > 4 && G.hintOn) (G.hintOn = false), hud.hints("");
      if (G.ph < 3 || G.then) return;
      if (G.resT > 0 && (G.resT -= dt) <= 0) hud.say(""), hud.show(false), (G.resU = 0);
      if (G.resT <= 0 && (G.resU = (G.resU || 0) - dt) <= 0) (G.resU = 0.25), this.results(v, rc);
    }
    // こいでいるか(鎖の音に使う)
    pedal(v) { const b = this.G.btn; return (b & B.GAS || this.opt.auto) && !(b & B.BRAKE) && !v[42] && !v[56] && v[27] > 0; }
  };
})();
