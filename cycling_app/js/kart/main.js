// カートレースの進行: 読みこみ → はじめの画面 → レース → 結果。走りの計算は全部 C++(core.wasm)。ここは、操作・時間・絵の細かさの調整・画面の切りかえ
(() => {
  const KT = window.KT, Q = new URLSearchParams(location.search), $ = (s) => document.querySelector(s), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const VER = (KT.VER = (document.currentScript.src.match(/\?v=[\w.]+/) || [""])[0]);
  const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  const LAPS = 3, B = { GAS: 1, BRAKE: 2, DRIFT: 4, ITEM: 8, BACK: 16, UP: 32, LOOK: 64 };
  window.addEventListener("error", (e) => (KT.errors ||= []).push(String(e.message))), window.addEventListener("unhandledrejection", (e) => (KT.errors ||= []).push(String(e.reason?.stack || e.reason)));

  // ---------- 操作 ----------
  const KEYS = { ArrowUp: B.GAS, KeyW: B.GAS, ArrowDown: B.BRAKE | B.BACK, KeyS: B.BRAKE | B.BACK, Space: B.DRIFT, ShiftLeft: B.DRIFT, ShiftRight: B.DRIFT, KeyX: B.DRIFT, KeyC: B.DRIFT, KeyE: B.ITEM, KeyZ: B.ITEM, KeyL: B.ITEM, Enter: B.ITEM, KeyR: B.ITEM | B.BACK | B.UP, KeyQ: B.LOOK };
  const NAV = { ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down", ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right", Enter: "ok", Space: "ok", Escape: "back", Backspace: "back" };
  const inp = { down: {}, tap: 0, touch: 0, touchSteer: 0, padBtn: 0, padSteer: 0, padWas: {}, padRep: 0 };
  const steer = () => clamp((inp.down.ArrowRight || inp.down.KeyD ? 1 : 0) - (inp.down.ArrowLeft || inp.down.KeyA ? 1 : 0) + inp.touchSteer + inp.padSteer, -1, 1);
  const buttons = () => { let b = inp.touch | inp.padBtn | inp.tap; for (const k in inp.down) if (inp.down[k]) b |= KEYS[k] || 0; inp.tap = 0; return b; };
  const letGo = () => { (inp.down = {}), (inp.tap = 0), (inp.touch = 0), (inp.touchSteer = 0); };
  // ゲームパッド(標準の並び)
  const pad = () => {
    let g = null;
    try { for (const p of navigator.getGamepads?.() || []) if (p && p.connected && p.mapping === "standard") { g = p; break; } } catch (e) {}
    (inp.padBtn = 0), (inp.padSteer = 0);
    if (!g) return;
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
      if (now[k] && (!was || (k.length > 2 && k !== "back" && k !== "start" && t > inp.padRep))) (inp.padRep = t + (was ? 130 : 380)), k === "start" ? menuKey("start") : screen() && menuKey(k);
      inp.padWas[k] = now[k];
    }
    if (b && G.mode === "race") G.au?.unlock();
  };

  // ---------- 絵の細かさの自動調整 ----------
  // 画面の書きかえに間に合わないコマが続いたら、描く点の数を減らす(物は減らさない)。余裕があれば、少しずつもどす。決まった細かさは覚えておく
  class Gov {
    constructor(R) { this.R = R, this.T0 = 1 / 60, this.fix = 0, this.reset(), (this.wait = 8), (this.calm = 0), (this.trial = 0), (this.rate = 0), (this.bad = 0); }
    key() { return "kart_scale_" + Math.round((this.R.canvas.width * this.R.canvas.height) / 1e5); }
    reset() { (this.t = 0), (this.n = 0), (this.late = 0), (this.skip = 6), (this.short = 0), (this.huge = 0); }
    start(fix) {
      this.fix = fix;
      const px = this.R.canvas.width * this.R.canvas.height;
      this.set(fix || store.get(this.key(), px > 6e6 ? 0.75 : px > 3.5e6 ? 0.9 : 1), true);
    }
    set(s, first) { s = clamp(Math.round(s * 50) / 50, 0.4, 1); if (s !== this.R.scale || first) (this.R.scale = s), this.R.resize(), first || store.set(this.key(), s); this.reset(); }
    tick(d) {
      // 1コマに0.25秒より長くかかるのが続くときは、待たずに大きく下げる(1回だけなら、別の画面を見ていたとき)
      if (d > 0.25) { if (++this.huge > 3 && !this.fix) this.set(this.R.scale * 0.6); return; }
      this.huge = 0;
      if (this.skip-- > 0) return;
      this.t += d, this.n++;
      if (d > this.T0 * 1.42) this.late++;
      if (d < this.T0 * 0.72) this.short++;
      if (this.t < 1) return;
      const r = (this.rate = this.late / this.n), s = this.R.scale;
      if (this.short > this.n * 0.6) this.T0 *= 0.5; // 思っていたより速い画面だった
      this.t = this.n = this.late = this.short = 0;
      if (this.fix) return;
      if (this.trial && r > 0.05) { this.set(this.trial), (this.trial = 0), (this.wait = Math.min(240, this.wait * 2)), (this.calm = 0); return; }
      if (r > 0.45) this.set(s * 0.74), (this.calm = 0);
      else if (r > 0.12) this.set(s * 0.88), (this.calm = 0);
      else if (r > 0.045) { if (++this.bad > 1) this.set(s * 0.94), (this.bad = 0); this.calm = 0; }
      else {
        this.bad = 0;
        if (this.trial && this.calm > 3) this.trial = 0;
        if (++this.calm > this.wait && s < 1) (this.trial = s), this.set(s * 1.08), (this.calm = 0);
      }
    }
  }

  // ---------- 進行 ----------
  const G = (KT.G = { mode: "load", fade: 1, fadeTo: 0, white: 0, t: 0, ph: -1 });
  const opt = { music: 0.8, sfx: 0.9, auto: matchMedia("(pointer: coarse)").matches ? 1 : 0, assist: 0, res: 0, perf: 0, ...store.get("kart_opts", {}) };
  const sel = { course: 0, look: 0, bike: 2, cls: 1, ...store.get("kart_sel", {}) };
  (sel.course = 0), (sel.look = clamp(sel.look | 0, 0, 7)), (sel.bike = clamp(sel.bike | 0, 0, 4)), (sel.cls = clamp(sel.cls | 0, 0, 2));
  if (Q.has("res")) opt.res = +Q.get("res");
  const cv = $("#k"), hud = (G.hud = new KT.Hud($("#ui"), null));
  let x = null, R = null, A = null, au = null, gov = null, evSeen = 0, buf = null, f32 = null, i32 = null;
  const mem = () => { if (buf !== x.memory.buffer) (buf = x.memory.buffer), (f32 = new Float32Array(buf)), (i32 = new Int32Array(buf)); };
  const view = () => { mem(); const o = x.kt_ptr(30) >> 2; return f32.subarray(o, o + 64); }, racers = () => { mem(); const o = x.kt_ptr(31) >> 2; return f32.subarray(o, o + 128); };
  const screen = () => G.pause || G.res || G.menu;
  const bestKey = (s) => `n${s.cls}`, best = () => store.get("kart_best", {});

  const fit = () => {
    const d = Math.min(window.devicePixelRatio || 1, 3), w = Math.max(2, Math.round(cv.clientWidth * d)), h = Math.max(2, Math.round(cv.clientHeight * d)), k = Math.min(1, Math.sqrt(8.4e6 / (w * h)));
    const W = Math.round(w * k), H = Math.round(h * k);
    if (cv.width === W && cv.height === H) return false;
    (cv.width = W), (cv.height = H);
    return true;
  };

  function draw(v, dt, o = {}) {
    A.sync(), (A.cam = [v[16], v[17], v[18], Math.max(dt, 1 / 120)]);
    mem();
    const n = x.kt_num(39), lo = x.kt_ptr(39) >> 2, L = (G.L ||= []), bo = x.kt_ptr(32) >> 2, K = (G.K ||= Array.from({ length: 8 }, () => [0, 0, 0, 0, 0]));
    L.length = n;
    for (let i = 0; i < n; i++) { const a = lo + i * 12, l = (L[i] ||= { p: [0, 0, 0], r: 0, c: [0, 0, 0], in: 0, d: [0, 0, 0], out: 0 }); (l.p[0] = f32[a]), (l.p[1] = f32[a + 1]), (l.p[2] = f32[a + 2]), (l.r = f32[a + 3]), (l.c[0] = f32[a + 4]), (l.c[1] = f32[a + 5]), (l.c[2] = f32[a + 6]), (l.in = f32[a + 7]), (l.d[0] = f32[a + 8]), (l.d[1] = f32[a + 9]), (l.d[2] = f32[a + 10]), (l.out = f32[a + 11]); }
    for (let i = 0; i < 8; i++) for (let j = 0; j < 5; j++) K[i][j] = f32[bo + i * 5 + j];
    R.frame({ time: v[7], dt: dt || 1 / 60, eye: [v[0], v[1], v[2]], right: [v[4], v[5], v[6]], up: [v[8], v[9], v[10]], fwd: [v[12], v[13], v[14]], fov: v[3], plane: [v[20], v[21], v[22], v[23]], vel: [v[16], v[17], v[18]], shutter: 1 / 60, rain: 1, fog: 1, flash: v[11], lights: L, bikes: K, drops: 0, blur: 0.5, chroma: 0.007 + 0.007 * v[19], fade: G.fade, white: G.white, ...o });
  }

  // ---------- はじめの画面 ----------
  const place = () => { x.kt_start(sel.cls, LAPS, sel.bike, sel.look, 7, 7, 0), (evSeen = x.kt_num(40)); };
  const saveSel = () => store.set("kart_sel", { look: sel.look, bike: sel.bike, cls: sel.cls });
  function toMenu() {
    G.pause?.close(), G.res?.close(), (G.pause = G.res = null), au.hold(false), hud.show(false), hud.cine(false), hud.hints(""), hud.say(""), hud.banner(""), hud.toast("");
    G.tc && (G.tc.hidden = true);
    place(), (G.mode = "menu"), (G.fade = 1), (G.fadeTo = 0), letGo();
    G.menu = hud.menu(sel, {
      ui: (n) => au.ui(n), best: (s) => best()[bestKey(s)],
      change: (k) => { if (k === "look" || k === "bike") (G.white = 0.12), place(); saveSel(); },
      start: () => { au.ui("OK"); if (sel.course === 0) return race(true); try { localStorage.setItem("city_race_world", sel.course === 2 ? "magma" : "city"); } catch (e) {} location.href = "street.html"; },
      opts: () => { au.ui("UI"), pause(true); },
    });
    if (au.id !== "menu") au.music("menu", { fade: 0.8 });
  }

  // ---------- レース ----------
  function race(movie) {
    saveSel(), G.menu?.close(), G.pause?.close(), G.res?.close(), (G.menu = G.pause = G.res = null), au.unlock(), au.hold(false);
    au.music(null, { out: 0.4 });
    (G.fadeTo = 1), (G.then = () => {
      x.kt_start(sel.cls, LAPS, sel.bike, sel.look, (Math.random() * 1e6) | 0, 7, 0), (evSeen = x.kt_num(40));
      if (!movie) x.kt_skip(1);
      hud.reset(), (hud.rk0 = undefined), (G.mode = "race"), (G.ph = -1), (G.fadeTo = 0), (G.ped = false), letGo(), (G.resT = 0), (G.rec = false), R.first = true;
      if (movie) au.music("intro");
      if (G.tc) G.tc.hidden = false;
    });
  }
  function pause(settings) {
    if (G.pause || (G.mode === "race" && G.ph >= 3 && !settings)) return;
    const inRace = G.mode === "race";
    if (inRace) au.hold(true), (G.hold = true);
    letGo();
    G.pause = hud.pause(inRace, opt, {
      ui: (n) => au.ui(n),
      resume: () => { G.pause.close(), (G.pause = null), (G.hold = false), au.hold(false), letGo(), (last = 0); },
      again: () => { G.hold = false, race(false); }, menu: () => { (G.hold = false), au.hold(false), au.music(null, { out: 0.2 }), toMenu(); },
      set: (k, v) => { store.set("kart_opts", opt); if (k === "music" || k === "sfx") au.volume({ [k]: v }); if (k === "res") gov.start(v), (G.dirty = true); if (k === "perf" && !v) hud.perf(""); },
    });
  }
  const dash = "—";
  function table(v, rc, over) {
    const o = [...Array(8).keys()].sort((a, b) => rc[a * 16 + 6] - rc[b * 16 + 6]), L = x.kt_f(0);
    return { me: o.indexOf(0), rows: o.map((i) => { const q = i * 16, fin = rc[q + 8] > 0, left = LAPS * L - rc[q + 5]; return { look: rc[q + 10], bike: rc[q + 15], fin: fin || over, t: fin ? rc[q + 9] : v[26] + left / Math.max(8, rc[q + 11] || 18) }; }) };
  }
  function results(v, rc) {
    const T = table(v, rc, v[24] === 4), rank = T.me + 1, me = T.rows[T.me];
    G.res ||= hud.results({ ui: (n) => au.ui(n), again: () => { au.ui("OK"), race(false); }, menu: () => { au.ui("BACK"), toMenu(); } });
    G.res.set(T.rows, T.me, `<span><span class="d">${rank}</span>位</span><small>${time3(me.t)}${G.rec ? "　自己ベスト更新!" : ""}　最速の1周 ${KT.time(v[53])}</small>`);
  }
  const time3 = (t) => "3周 " + KT.time(t);
  const KH = `<span><kbd>↑</kbd>こぐ</span><span><kbd>←</kbd><kbd>→</kbd>曲がる</span><span><kbd>Space</kbd>跳ねる・ドリフト</span><span><kbd>E</kbd>アイテム</span>`;
  // C++ の中で起きた出来事
  function events(v) {
    mem();
    const n = x.kt_num(40), o = x.kt_ptr(40) >> 2, E = KT.EV, I = KT.IT;
    if (n - evSeen > 64) evSeen = n - 64;
    for (; evSeen < n; evSeen++) {
      const a = o + (evSeen % 64) * 8, e = { t: i32[a], who: i32[a + 1], a: i32[a + 2], b: i32[a + 3], p: [f32[a + 4], f32[a + 5], f32[a + 6]], x: f32[a + 7] }, me = e.who === 0;
      au.event(e, v);
      if (e.t === E.COUNT) hud.say(String(e.a), { c: e.a === 1 ? "rgba(255,77,154,.9)" : "rgba(65,228,255,.85)" });
      else if (e.t === E.GO) hud.say("GO!", { c: "rgba(255,203,69,.95)" });
      else if (!me) { if (e.t === E.WIND) hud.toast("大むかい風!", "#a8c8ff"); continue; }
      else if (e.t === E.ITEM) hud.got(e.a, e.b);
      else if (e.t === E.STALL) hud.toast("早すぎた! ペダルが空回り", "#ff9a9a");
      else if (e.t === E.SLIP) hud.toast("スリップストリーム!", "#8ff0ff");
      else if (e.t === E.LAP) {
        const rc = racers();
        hud.lapTime(v[26] - (G.lap0 || 0), rc[14] > 0 && Math.abs(rc[14] - (v[26] - (G.lap0 || 0))) < 0.02 && e.a > 2), (G.lap0 = v[26]);
        if (e.b) hud.banner("ファイナルラップ"), au.music(null, { out: 0.2 }), au.play("FINAL", { g: 0.75 }), au.music("last", { at: 2.05 });
        else hud.toast(`${e.a}周目`, "#8ff0ff");
      } else if (e.t === E.FINISH) finish(v, e.a);
    }
  }
  function finish(v, rank) {
    const t = v[52] || v[26], k = bestKey(sel), all = best(), old = all[k];
    G.rec = !old || t < old.t;
    if (G.rec) (all[k] = { t, lap: v[53], rank: rank + 1 }), store.set("kart_best", all);
    hud.say(rank === 0 ? "優勝!" : "ゴール!", { stay: true, c: rank === 0 ? "rgba(255,203,69,.95)" : "rgba(65,228,255,.8)" }), hud.banner(""), hud.toast("");
    au.music(null, { out: 0.15 }), au.play(rank === 0 ? "WIN" : "GOAL", { g: 0.85, r: rank > 3 ? 0.94 : 1 }), au.music("menu", { at: 4.2, fade: 1.6 });
    if (G.tc) G.tc.hidden = true;
  }
  // 場面が変わったとき
  function phase(p, v) {
    G.ph = p;
    if (p === 0) hud.show(false), hud.cine(true, `${LAPS}周・8人・${KT.CLASSES[sel.cls][0]}`, G.tc ? "さわるととばせます" : "<kbd>Space</kbd> でとばす");
    if (p === 1) hud.cine(false), hud.show(true), hud.hints(G.tc ? "" : KH), (G.hintOn = true), au.music("race", { at: 4 - KT.COUNT_SEC - 0.05, out: 0.5 }), (G.lap0 = 0);
    if (p === 2) hud.show(true);
    if (p === 3) (G.resT = 2.9), hud.hints("");
  }

  // ---------- キーと画面の操作 ----------
  function menuKey(a) {
    if (a === "start") { if (G.pause) menuKey("back"); else if (G.mode === "race" && !G.res) pause(); else if (G.menu) menuKey("ok"); return; }
    (G.pause || G.res || G.menu)?.nav(a);
  }
  addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || G.mode === "load") return;
    au?.unlock();
    const S = screen(), k = e.code;
    if (S) { const a = k === "KeyP" ? "back" : NAV[k]; if (a && !(e.target.type === "range" && /left|right/.test(a))) e.preventDefault(), (!e.repeat || /up|down|left|right/.test(a)) && menuKey(a); return; }
    if (k === "Escape" || k === "KeyP") return e.preventDefault(), pause();
    if (KEYS[k] || /^Arrow|^Key[AD]$/.test(k)) { e.preventDefault(); if (!e.repeat) (inp.down[k] = 1), (inp.tap |= KEYS[k] || 0); }
  });
  addEventListener("keyup", (e) => { inp.down[e.code] = 0; });
  addEventListener("blur", letGo);
  // 別の画面へ移ったら、レースはひと休み。はじめの画面と結果の画面では、音だけ止める
  document.addEventListener("visibilitychange", () => { if (document.hidden && G.mode === "race" && G.ph < 3) pause(); if (!G.hold) au?.hold(document.hidden); });
  addEventListener("pointerdown", (e) => { au?.unlock(); if (G.mode === "race" && G.ph === 0 && !screen()) x.kt_skip(1); if (e.pointerType === "touch" && !G.tc && G.mode !== "load") (G.tc = hud.touch(inp, () => pause())), (G.tc.hidden = G.mode !== "race"), (opt.auto = 1); });
  addEventListener("contextmenu", (e) => e.preventDefault());
  addEventListener("resize", () => { G.sized = false; });

  // ---------- 毎コマ ----------
  let last = 0, drift = 0;
  const cpu = { sim: 0, draw: 0, n: 0, t: 0, f: 0 };
  function loop(now) {
    requestAnimationFrame(loop);
    if (!last) { last = now; return; }
    const d = (now - last) / 1000;
    last = now;
    // 進める時間を、画面の書きかえの間隔(の整数倍)にそろえる。ずれは少しずつ返す
    const T0 = gov.T0;
    let dt = Math.max(1, Math.round(d / T0)) * T0;
    drift = clamp(drift + d - dt, -0.05, 0.05), (dt += drift * 0.06), (drift *= 0.94), (dt = clamp(dt, 0.001, 0.1));
    pad();
    if (!G.sized) (G.sized = true), fit() && (R.resize(), gov.start(opt.res)), x.kt_aspect(cv.clientWidth / cv.clientHeight), hud.mapInit(), (G.dirty = true);
    if (G.hold) { if (G.dirty) draw(view(), 0), (G.dirty = false); return; }
    G.t += dt;
    G.fade += clamp(G.fadeTo - G.fade, -dt / 0.35, dt / 0.35), (G.white = Math.max(0, G.white - dt * 0.6));
    if (G.fade >= 1 && G.then) { const f = G.then; (G.then = null), f(); }
    const t0 = performance.now();
    if (G.mode === "menu") {
      const tall = cv.clientWidth < cv.clientHeight, s = G.t;
      tall ? x.kt_menu(dt, 0.5 + 0.10 * Math.sin(s * 0.21), 1.05, 4.7, 0.18, 0, 46) : x.kt_menu(dt, 0.5 + 0.10 * Math.sin(s * 0.21), 1.12 + 0.10 * Math.sin(s * 0.16), 3.55 + 0.12 * Math.sin(s * 0.13), 0.97, -1.02, 34);
    } else x.kt_step(dt, G.then ? 0 : steer(), G.then ? 0 : (G.btn = buttons()), opt.assist, opt.auto);
    const v = view(), rc = racers(), t1 = performance.now();
    if (G.mode === "race") {
      if (!G.then && v[24] !== G.ph) phase(v[24], v);
      events(v);
      if (G.ph >= 1 && !G.res) hud.race(v, rc, dt, au);
      if (v[26] > 4 && G.hintOn) (G.hintOn = false), hud.hints("");
      if (G.ph >= 3 && !G.then) { if (G.resT > 0 && (G.resT -= dt) <= 0) hud.say(""), hud.show(false), (G.resU = 0); if (G.resT <= 0 && (G.resU = (G.resU || 0) - dt) <= 0) (G.resU = 0.25), results(v, rc); }
    } else events(v);
    const gas = (G.btn & B.GAS || opt.auto) && !(G.btn & B.BRAKE);
    au.update(v, { menu: G.mode === "menu", run: G.mode === "race" && G.ph >= 1 && (G.ph < 3 || v[25] < 4), ped: gas && !v[42] && !v[56] && v[27] > 0, crowd: G.crowd ? G.crowd[Math.floor(v[55] / 8) % G.crowd.length] : 0 }, dt);
    draw(v, dt);
    const t2 = performance.now();
    gov.tick(d);
    (cpu.sim += t1 - t0), (cpu.draw += t2 - t1), cpu.n++, (cpu.t += d);
    if (cpu.t > 0.5) {
      G.stat = { fps: cpu.n / cpu.t, hz: 1 / gov.T0, late: gov.rate, scale: R.scale, w: R.R.w, h: R.R.h, sim: cpu.sim / cpu.n, draw: cpu.draw / cpu.n };
      if (opt.perf) { const s = G.stat; hud.perf(`${s.fps.toFixed(0)} コマ/秒(画面 ${s.hz.toFixed(0)}Hz)\n間に合わないコマ ${(s.late * 100).toFixed(1)}%\n描く点 ${s.w}×${s.h}(${Math.round(s.scale * 100)}%)\n計算 ${s.sim.toFixed(2)}ms 描く指示 ${s.draw.toFixed(2)}ms`); }
      cpu.sim = cpu.draw = cpu.n = cpu.t = 0;
    }
  }
  // 画面の書きかえの間隔を、何も描かずに測る
  const measure = () => new Promise((ok) => { const a = []; let p = 0; const f = (t) => { if (p) a.push(t - p); p = t; if (a.length < 26) return requestAnimationFrame(f); a.sort((q, w) => q - w); ok(clamp(a[10] / 1000, 1 / 250, 1 / 30)); }; requestAnimationFrame(f); });

  (async () => {
    const ld = hud.loading();
    try {
      const core = await KT.loadCore("js/kart/core.wasm" + VER);
      (x = core.x), (hud.core = core);
      await document.fonts?.ready;
      ld.set(0.03, "街を組み立てています");
      await new Promise((ok) => setTimeout(ok, 20));
      x.kt_world(0), (hud.trackLen = x.kt_f(0)), (hud.startS = x.kt_f(1)), fit();
      try { R = new KT.Renderer(cv, core, { base: "assets/kart/", ver: VER, samples: 4, texSize: Q.has("ts") ? +Q.get("ts") : 1024, keep: Q.has("keep") }); } catch (e) { return hud.error("このブラウザでは、3D の絵を描けませんでした(WebGL2 が必要です)。<br>Chrome か Safari の新しい版で開いてください。"); }
      A = new KT.Actors(R), (A.ready = A.load());
      (gov = G.gov = new Gov(R)), (au = G.au = new KT.Audio(core, opt)), (G.R = R), (G.x = x), (G.opt = opt), (G.sel = sel);
      cv.addEventListener("webglcontextlost", (e) => { e.preventDefault(), (G.hold = true), hud.error(`画面を描く部品が止まりました。<br><a href="race.html">読みこみ直す</a>`); });
      await R.load((p, t) => ld.set(0.05 + p * 0.95, t));
      // 歓声の量: コースの8mごとに、近くの観客の数から
      { mem(); const n = x.kt_num(5), c = x.kt_ptr(5) >> 2, N = x.kt_num(9), s = x.kt_ptr(9) >> 2, M = Math.floor(x.kt_f(0) / 8), D = new Float32Array(M); for (let i = 0; i < M; i++) { const o = s + Math.min(N - 1, Math.round(((i * 8) / x.kt_f(0)) * N)) * 19, X = f32[o], Z = f32[o + 2]; for (let j = 0; j < n; j++) { const a = f32[c + j * 4] - X, b = f32[c + j * 4 + 2] - Z; D[i] += 1 / (1 + (a * a + b * b) / 150); } } const mx = Math.max(...D); G.crowd = D.map((q) => Math.pow(q / mx, 0.8)); }
      gov.T0 = await measure();
      // 初めて使う絵の部品で途中に引っかからないように、読みこみの間に、レースのあちこちを小さく描いておく
      ld.set(1, "もうすぐです"), await new Promise((ok) => setTimeout(ok, 20));
      (R.scale = 0.25), R.resize(), x.kt_start(1, LAPS, 0, 0, 7, 5, 1), x.kt_skip(1);
      for (const n of [20, 440, 1300]) { for (let k = 0; k < n; k++) x.kt_step(1 / 60, 0, 0, 0, 1); draw(view(), 1 / 60); }
      R.gl.bindFramebuffer(R.gl.FRAMEBUFFER, null), R.gl.readPixels(0, 0, 1, 1, R.gl.RGBA, R.gl.UNSIGNED_BYTE, new Uint8Array(4)), (R.first = true);
      gov.start(opt.res), toMenu(), ld.done(), requestAnimationFrame(loop), (G.ready = true);
      au.build();
    } catch (e) {
      (KT.errors ||= []).push(String(e?.stack || e)), hud.error("読みこみに失敗しました。通信を確かめて、もう一度開いてください。");
    }
  })();
})();
