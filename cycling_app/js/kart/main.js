// カートレースの進行: 読みこみ → はじめの画面 → レース → 結果。走りの計算は全部 C++(core.wasm)。ここは、操作・時間・絵の細かさの調整・画面の切りかえ
(() => {
  const KT = window.KT, Q = new URLSearchParams(location.search), $ = (s) => document.querySelector(s), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const VER = (KT.VER = (document.currentScript.src.match(/\?v=[\w.]+/) || [""])[0]);
  const LAPS = 3, store = KT.store;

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
  const opt = KT.loadOpts(), sel = KT.loadSel();
  if (Q.has("res")) opt.res = +Q.get("res");
  const cv = $("#k"), hud = (G.hud = new KT.Hud($("#ui"), null));
  let x = null, R = null, A = null, au = null, gov = null, P = null, last = 0, drift = 0;

  const fit = () => {
    const d = Math.min(window.devicePixelRatio || 1, 3), w = Math.max(2, Math.round(cv.clientWidth * d)), h = Math.max(2, Math.round(cv.clientHeight * d)), k = Math.min(1, Math.sqrt(8.4e6 / (w * h)));
    const W = Math.round(w * k), H = Math.round(h * k);
    if (cv.width === W && cv.height === H) return false;
    (cv.width = W), (cv.height = H);
    return true;
  };

  function draw(v, dt, o = {}) {
    A.sync(), (A.cam = [v[16], v[17], v[18], Math.max(dt, 1 / 120)]);
    P.mem();
    const f32 = P.f32;
    const n = x.kt_num(39), lo = x.kt_ptr(39) >> 2, L = (G.L ||= []), bo = x.kt_ptr(32) >> 2, K = (G.K ||= Array.from({ length: 8 }, () => [0, 0, 0, 0, 0]));
    L.length = n;
    for (let i = 0; i < n; i++) { const a = lo + i * 12, l = (L[i] ||= { p: [0, 0, 0], r: 0, c: [0, 0, 0], in: 0, d: [0, 0, 0], out: 0 }); (l.p[0] = f32[a]), (l.p[1] = f32[a + 1]), (l.p[2] = f32[a + 2]), (l.r = f32[a + 3]), (l.c[0] = f32[a + 4]), (l.c[1] = f32[a + 5]), (l.c[2] = f32[a + 6]), (l.in = f32[a + 7]), (l.d[0] = f32[a + 8]), (l.d[1] = f32[a + 9]), (l.d[2] = f32[a + 10]), (l.out = f32[a + 11]); }
    for (let i = 0; i < 8; i++) for (let j = 0; j < 5; j++) K[i][j] = f32[bo + i * 5 + j];
    R.frame({ time: v[7], dt: dt || 1 / 60, eye: [v[0], v[1], v[2]], right: [v[4], v[5], v[6]], up: [v[8], v[9], v[10]], fwd: [v[12], v[13], v[14]], fov: v[3], plane: [v[20], v[21], v[22], v[23]], vel: [v[16], v[17], v[18]], shutter: 1 / 60, rain: 1, fog: 1, flash: v[11], lights: L, bikes: K, drops: 0, blur: 0.5, chroma: 0.007 + 0.007 * v[19], fade: G.fade, white: G.white, ...o });
  }

  // ---------- はじめの画面 ----------
  const place = () => { x.kt_start(sel.cls, LAPS, sel.bike, sel.look, 7, 7, 0), (P.ev = x.kt_num(40)); };
  function toMenu() {
    P.close(), au.hold(false), hud.show(false), hud.cine(false), hud.hints(""), hud.say(""), hud.banner(""), hud.toast("");
    G.tc && (G.tc.hidden = true);
    place(), (G.mode = "menu"), (G.fade = 1), (G.fadeTo = 0), P.letGo();
    G.menu = hud.menu(sel, {
      ui: (n) => au.ui(n), best: (s) => KT.best()[KT.bestKey(s)],
      change: (k) => { if (k === "look" || k === "bike") (G.white = 0.12), place(); KT.saveSel(sel); },
      start: () => { au.ui("OK"), KT.saveSel(sel), sel.course === 0 ? race(true) : (location.href = "street.html"); },
      more: () => { au.ui("UI"), KT.saveSel(sel), (location.href = "street.html?setup"); },
      opts: () => { au.ui("UI"), P.pause(true); },
    });
    if (au.id !== "menu") au.music("menu", { fade: 0.8 });
  }

  // ---------- レース ----------
  function race(movie) {
    KT.saveSel(sel), P.close(), au.unlock(), au.hold(false);
    au.music(null, { out: 0.4 });
    (G.fadeTo = 1), (G.then = () => { x.kt_start(sel.cls, LAPS, sel.bike, sel.look, (Math.random() * 1e6) | 0, 7, 0), P.begin(movie), (G.fadeTo = 0), (R.first = true); });
  }
  addEventListener("resize", () => { G.sized = false; });

  // ---------- 毎コマ ----------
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
    P.pad();
    if (!G.sized) (G.sized = true), fit() && (R.resize(), gov.start(opt.res)), x.kt_aspect(cv.clientWidth / cv.clientHeight), hud.mapInit(), (G.dirty = true);
    if (G.hold) { if (G.dirty) draw(P.view(), 0), (G.dirty = false); return; }
    G.t += dt;
    G.fade += clamp(G.fadeTo - G.fade, -dt / 0.35, dt / 0.35), (G.white = Math.max(0, G.white - dt * 0.6));
    if (G.fade >= 1 && G.then) { const f = G.then; (G.then = null), f(); }
    const t0 = performance.now();
    if (G.mode === "menu") {
      const tall = cv.clientWidth < cv.clientHeight, s = G.t;
      tall ? x.kt_menu(dt, 0.5 + 0.10 * Math.sin(s * 0.21), 1.05, 4.7, 0.18, 0, 46) : x.kt_menu(dt, 0.5 + 0.10 * Math.sin(s * 0.21), 1.12 + 0.10 * Math.sin(s * 0.16), 3.55 + 0.12 * Math.sin(s * 0.13), 0.97, -1.02, 34);
    } else x.kt_step(dt, G.then ? 0 : P.steer(), G.then ? 0 : (G.btn = P.buttons()), opt.assist, opt.auto);
    const v = P.view(), rc = P.racers(), t1 = performance.now();
    if (G.mode === "race") P.tick(v, rc, dt);
    else P.events(v);
    au.update(v, { menu: G.mode === "menu", run: G.mode === "race" && G.ph >= 1 && (G.ph < 3 || v[25] < 4), ped: P.pedal(v), crowd: G.crowd ? G.crowd[Math.floor(v[55] / 8) % G.crowd.length] : 0, rain: 1 }, dt);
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
      P = G.P = new KT.Play({ x, hud, au, G, opt, sel, laps: LAPS, intro: () => `${LAPS}周・8人・${KT.CLASSES[sel.cls][0]}`, lapText: (n) => `${n}周目`, lastText: "ファイナルラップ", timeText: (t) => `${LAPS}周 ${t}`, lapBest: true, again: () => race(false), menu: toMenu, set: (k, v) => { if (k === "res") gov.start(v), (G.dirty = true); } });
      cv.addEventListener("webglcontextlost", (e) => { e.preventDefault(), (G.hold = true), hud.error(`画面を描く部品が止まりました。<br><a href="race.html">読みこみ直す</a>`); });
      await R.load((p, t) => ld.set(0.05 + p * 0.95, t));
      // 歓声の量: コースの8mごとに、近くの観客の数から
      { P.mem(); const f32 = P.f32, n = x.kt_num(5), c = x.kt_ptr(5) >> 2, N = x.kt_num(9), s = x.kt_ptr(9) >> 2, M = Math.floor(x.kt_f(0) / 8), D = new Float32Array(M); for (let i = 0; i < M; i++) { const o = s + Math.min(N - 1, Math.round(((i * 8) / x.kt_f(0)) * N)) * 19, X = f32[o], Z = f32[o + 2]; for (let j = 0; j < n; j++) { const a = f32[c + j * 4] - X, b = f32[c + j * 4 + 2] - Z; D[i] += 1 / (1 + (a * a + b * b) / 150); } } const mx = Math.max(...D); G.crowd = D.map((q) => Math.pow(q / mx, 0.8)); }
      gov.T0 = await measure();
      // 初めて使う絵の部品で途中に引っかからないように、読みこみの間に、レースのあちこちを小さく描いておく
      ld.set(1, "もうすぐです"), await new Promise((ok) => setTimeout(ok, 20));
      (R.scale = 0.25), R.resize(), x.kt_start(1, LAPS, 0, 0, 7, 5, 1), x.kt_skip(1);
      for (const n of [20, 440, 1300]) { for (let k = 0; k < n; k++) x.kt_step(1 / 60, 0, 0, 0, 1); draw(P.view(), 1 / 60); }
      R.gl.bindFramebuffer(R.gl.FRAMEBUFFER, null), R.gl.readPixels(0, 0, 1, 1, R.gl.RGBA, R.gl.UNSIGNED_BYTE, new Uint8Array(4)), (R.first = true);
      gov.start(opt.res), toMenu(), ld.done(), requestAnimationFrame(loop), (G.ready = true);
      au.build();
    } catch (e) {
      (KT.errors ||= []).push(String(e?.stack || e)), hud.error("読みこみに失敗しました。通信を確かめて、もう一度開いてください。");
    }
  })();
})();
