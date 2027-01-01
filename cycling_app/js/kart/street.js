// 本物の街・マグマの谷でのカートレース。走りの計算は、雨あかり市と同じ C++(core.wasm)。街・道・車・人の絵は js/city.js と js/world.js(three.js)。
// ここは、その2つをつなぐ所: 道の形と車の場所を C++ へ渡し、C++ が決めた選手・カメラ・アイテムの場所を、街の中に置く。
// js/city.js は、Race.on() が true の間、自分の走り・カメラ・画面の文字のかわりに、ここの tick・place・camera・draw を毎コマ呼ぶ
const Race = (() => {
  const KT = window.KT, Q = new URLSearchParams(location.search), clamp = (v, a, b) => Math.max(a, Math.min(b, v)), RAD = 180 / Math.PI;
  const VER = (KT.VER = (document.currentScript.src.match(/\?v=[\w.]+/) || [""])[0]), LAPS = 3; // 1本の道を、3つの区間に分ける
  const LIFT = 0.068; // 道の面は、地面より 6.8cm 上(js/city.js)
  const SIDE = 3.6; // js/hazard.js の横の場所(走る線から右へ何m)と、C++ の横の場所(道の真ん中から右へ何m)の差
  const G = (KT.G = { mode: "load", ph: -1, fade: 0, fadeTo: 0 }), opt = KT.loadOpts(), sel = KT.loadSel();
  if (Q.has("setup") || !sel.course) sel.course = 1;
  opt.view ??= 0;
  const MAGMA = sel.course === 2, TOD = ["day", "dusk", "night", "rain"];
  World.pick(MAGMA ? "magma" : "");
  // 乗り手8人(KT.RIDERS と同じ順): 自転車の型の番号・ジャージ・差し色・フレームの色・背の高さ・体の横幅・ジャージの柄(js/wear.js)・うでカバー・靴下・くつ
  const TYPE = ["aero", "sprint", "all", "crit", "heavy"];
  const CAST = [
    [0, 0xd4122a, 0xf2f2f2, 0xb3122a, 1.8, 1.03, 2, 0xf2f2f2, 0xf2f2f2, 0xf2f2f2], [3, 0xff8cc4, 0xffffff, 0xf2f2f2, 1.62, 0.93, 4, 0xffffff, 0xff8cc4, 0xf2f2f2],
    [2, 0x1f7dff, 0xffffff, 0x123a7a, 1.76, 0.98, 1, 0x1f7dff, 0xf2f2f2, 0xf2f2f2], [1, 0xffc21a, 0x15161a, 0x1c1c1c, 1.72, 1.0, 5, 0x1b1c20, 0xffc21a, 0x17181b],
    [3, 0x22c98a, 0xf4fff8, 0x0b5f48, 1.64, 0.94, 3, 0x22c98a, 0xf2f2f2, 0xf2f2f2], [2, 0x8a4bff, 0xffe9ff, 0x2a1840, 1.68, 0.95, 6, 0x8a4bff, 0xf2f2f2, 0x17181b],
    [4, 0xff6a1a, 0x15161a, 0x26282b, 1.86, 1.08, 1, 0x1b1c20, 0xff6a1a, 0x17181b], [0, 0xe9edf2, 0x15161a, 0xdfe8ff, 1.78, 1.0, 5, 0xe9edf2, 0xf2f2f2, 0xf2f2f2],
  ];
  // 空・地面・まわりの明るさと、光る物の強さ(js/kart/parts3.js が、アイテムや煙を街の明るさに合わせるのに使う)
  const LIGHT = {
    day: [[0.62, 0.78, 1], [0.34, 0.33, 0.31], [0.95, 0.97, 1], 1],
    dusk: [[0.75, 0.5, 0.42], [0.2, 0.17, 0.16], [0.62, 0.5, 0.48], 1],
    night: [[0.05, 0.06, 0.1], [0.06, 0.055, 0.05], [0.2, 0.21, 0.26], 1],
    rain: [[0.055, 0.06, 0.085], [0.06, 0.055, 0.055], [0.2, 0.21, 0.26], 1],
    magma: [[0.3, 0.12, 0.07], [0.55, 0.17, 0.04], [0.5, 0.34, 0.28], 1],
  };
  // 落ちてくる物の音(js/hazard.js の音の名前 → KT.Audio の音・大きさ・高さ)
  const HSND = { hzwarn: ["WARN", 0.5, 1], crack: ["BOOM", 0.35, 1.7], meteor: ["GUST", 0.6, 0.6], blub: ["SPLASH", 0.4, 0.5], impact: ["BOOM", 1, 0.8], thud: ["LAND", 0.9, 0.7], splat: ["SPLASH", 0.7, 0.6], atsu: ["FIRE", 0.6, 1] };
  const B = []; // 8人の、絵のほうの入れ物(0 = 自分)
  const R = Array.from({ length: 8 }, (_, i) => ({ i, s: 0, d: 0, v: 0, fin: false, off: 0 })); // 8人の場所(s 道のり・d 横・off 地図の線から左へ何m)
  const L = {}, K = { a: 1, sh: 0, fp: false, fa: 0, roll: 0, blur: 0 }, mvE = [];
  let on = false, C, S, WR, x = null, core, hud, au, P, road, parts, ld, fd, V = null, rc, cast = [], asp = 0, tm = "", tmp, hzR, HR, boot;
  const MBLUR = (() => { try { return localStorage.getItem("city_race_mblur") !== "0"; } catch { return true; } })();
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const top = (X, Z) => City._H(X, Z) + (WR ? LIFT : KT.lift(S.Roads.kindAt(X, Z))); // 画面に出ている道の面の高さ
  const msg = (t, f) => { L.f = f ?? L.f ?? 0.05; ld && ld.set(L.f, t); };
  const perf = (v) => { const e = document.getElementById("ct-perf"); if (e) e.hidden = !v; document.body.classList.toggle("perf", !!v); };

  // ---------- 読みこみ ----------
  // C++ の芯・画面の文字・音を用意する。js/city.js が道のりを調べるのと並べて進める
  const load = () => (boot ||= (async () => {
    let ui = document.getElementById("ui");
    if (!ui) (ui = document.createElement("div")), (ui.id = "ui"), document.body.append(ui);
    hud = G.hud = new KT.Hud(ui, null, { ...(MAGMA ? { logo: "MAGMA VALLEY", title: "マグマの谷" } : { logo: "CITY RACE", title: "本物の街" }), lap: "区間", open: true });
    (fd = document.createElement("div")).className = "fd";
    ui.prepend(fd), (ld = hud.loading());
    core = await KT.loadCore("js/kart/core.wasm" + VER);
    (x = G.x = core.x), (hud.core = core);
    await document.fonts?.ready;
    au = G.au = new KT.Audio(core, opt);
    P = G.P = new KT.Play({
      x, hud, au, G, opt, sel, laps: LAPS, again,
      intro: () => `${(P.total() / 1000).toFixed(1)}km・8人・${KT.CLASSES[sel.cls][0]}`, lapText: (n) => `区間 ${n} / ${LAPS}`, lastText: "最後の区間", timeText: (t) => t,
      menu: () => (location.href = "race.html"),
      hold: (h) => (C.sim.paused = h),
      key: (k) => k === "KeyV" && ((opt.view = (opt.view + 1) % 3), KT.store.set("kart_opts", opt), true),
      set: (k, v) => { if (k === "tod") C.setTime(TOD[v]); if (k === "perf") perf(v); },
      extra: () => [...(MAGMA ? [] : [{ k: "tod", t: "時間", a: [[0, "昼"], [1, "夕方"], [2, "夜"], [3, "雨の夜"]] }]), { k: "view", t: "視点", a: [[0, "うしろ"], [1, "自分の目"], [2, "ハンドル"]] }],
    });
    perf(opt.perf), au.build();
  })());

  // js/city.js の start から。街・道のり・自分とライバルの形ができたところで呼ばれる
  function start(ctx, yes) {
    if (!(on = !!yes)) return;
    (C = ctx), (S = City._state()), (WR = C.world());
    const T = C.THREE, len = C.routeLen(), v3 = () => new T.Vector3();
    tmp = { m: new T.Matrix4(), a: v3(), b: v3(), c: v3(), p: v3(), l: v3(), e: new T.Euler(), q: new T.Quaternion() };
    road = new KT.Road(KT.roadOf(S, City, WR)), x.kt_open(road.n, 1, 20, len - 8, LAPS), WR ? x.kt_level(1.01, 0) : x.kt_level(0.985, 1);
    (hud.trackLen = x.kt_f(0)), (hud.startS = x.kt_f(1));
    if (!WR) KT.store.set("kart_city", ":" + Math.round(len / 100)); // 自己ベストは、道のりの長さごとに覚える(js/kart/play.js の KT.bestKey)
    opt.tod = Math.max(0, TOD.indexOf(C.timeMode()));
    parts = new KT.Parts3({ THREE: T, x, scene: C.scene, H: top });
    for (const k of [false, true]) { const p = parts.part.find((q) => !!q.clear === k); if (p) parts.mesh(p, 1); } // 描く準備(js/city.js の Warm)を、走り出す前に済ませる
    parts.sample();
    // 選手: 自分はガレージの自転車と乗り手。相手7人は、同じ作りで、色と体格を変える(できあがるまでは、簡単な形)
    (C.rival.noClone = true), (B.length = 0), B.push(C.me, C.rival);
    for (let i = 2; i < 8; i++) { const b = C.makeBiker(0x555555, 0x222222); C.scene.add(b.g), B.push(b); }
    (cast = [...CAST.keys()].filter((k) => k !== sel.look)), (L.models = 7);
    cast.forEach((k, i) => {
      const b = B[i + 1], [t, kit, acc, frame, h, wt, design, cover, sock, shoe] = CAST[k];
      C.cpuBike({ bike: TYPE[t], kit, acc, frame, h, wt, design, cover, sock, shoe }).then((m) => {
        L.models--;
        if (!m) return;
        for (const o of b.g.children) o.visible = false;
        b.g.add(m.obj), (b.cpu = m), (b.up = null), m.obj.traverse((o) => o.isMesh && (o.castShadow = !o.userData.nsh));
      });
    });
    (G.mode = "load"), (L.t0 = performance.now()), (L.free = L.fin = L.drawAt = 0), (L.sync = null), (L.spots = false), (L.fenceT = 9), (V = null);
  }
  // C++ がなめらかにした道の左右の端(柵を置く所)を、街の車の側(road.lim)にも写す
  function edges(a, b) {
    const q = new Float32Array(x.memory.buffer, x.kt_ptr(9), road.n * 19);
    for (let i = Math.max(0, a); i <= Math.min(road.n - 1, b); i++) {
      const k = i * 19, o = road.of[i];
      (road.lm[i * 2] = o + q[k + 12] + q[k + 15]), (road.lm[i * 2 + 1] = o - q[k + 12] - q[k + 16]);
    }
  }
  // 道の変わった所を C++ へ渡す(1コマに ms だけ使う)
  function roads(ms) {
    const r = road.step(new Float32Array(x.memory.buffer, x.kt_ptr(44), road.n * 10), ms);
    if (!r) return;
    x.kt_route(r[0], r[1]);
    edges(r[0] - 32, r[1] + 14);
    if (!WR) S.Roads.laneCheck(r[0], r[1]);
    if (!L.spots) x.kt_spots(1), (L.spots = true), line(), x.kt_step(1 / 60, 0, 0, 0, 0), see();
    parts.build(), (L.fence = true);
  }
  // 建物の壁や外階段が、走る帯の中へはみ出していないか。自分の 64m・40m・14m 先で、2m ごとに1回ずつ調べ、はみ出していたら帯をその手前まで狭める
  // (壁の形は、近づいてから少しずつ調べられるようになるので、3回見る)
  function walls() {
    if (WR) return;
    P.mem();
    const f = P.f32, b = x.kt_ptr(9) >> 2, s0 = R[0].s;
    for (const [k, D] of [[0, 64], [1, 40], [2, 14]]) {
      const w = (L.wall ||= [0, 0, 0]), to = s0 + D;
      if (w[k] > to + 4 || w[k] < to - 24) w[k] = Math.max(0, to - 24);
      for (let n = 0; n < 3 && w[k] < to; n++, w[k] += 2) {
        const i = Math.round(w[k]), q = b + i * 19;
        if (i >= road.n) return;
        const X = f[q], Y = f[q + 1], Z = f[q + 2], rx = f[q + 6], rz = f[q + 8], hw = f[q + 12], e = [hw + f[q + 15], hw + f[q + 16]], o = [99, 99];
        for (const g of [0, 1]) {
          const sg = g ? 1 : -1;
          for (const h of [0.45, 1.25, 1.75]) { const t = S.CamHit.cast(X, Y + h, Z, X + rx * sg * e[g], Y + h, Z + rz * sg * e[g]); if (t < 1) o[g] = Math.min(o[g], t * e[g] - 0.02); }
          if (o[g] < 0.9) o[g] = o[g] < 0.4 ? 99 : 0.9; // まん中の近くに当たる物は、道をまたぐ物(橋の脚など)
        }
        if (o[0] < 99 || o[1] < 99) road.wall(i, o[0], o[1]), x.kt_wall(i, o[0], o[1]), (L.fence = 2);
      }
    }
  }
  // 読みこみ中: 道・相手の形・まわりの街がそろったら始める
  function wait() {
    const now = performance.now();
    if (C.sim.paused) return msg("街を読みこんでいます", 0.3 + 0.35 * Math.min(1, (now - L.t0) / 30000));
    L.free ||= now;
    if (L.models <= 0) keyMats(B[0].g); // 描く準備(Warm)の前に
    const w = now - L.free, ok = L.spots && road.i1 < road.i0 && L.models <= 0 && C.ready();
    msg("もうすぐです", 0.7 + 0.3 * Math.min(1, w / 20000));
    if (!L.spots || !(ok || w > 45000)) return void (L.fin = 0);
    if ((L.fin = (L.fin || 0) + 1) > 3) go(); // 見せる前に、3コマ描いておく(初めて描くときの引っかかりを、画面の下で済ませる)
  }
  // 読みこみの画面の下を、いま描かなくてよいか。描き終わってから1.5秒は描かない(形を描画の装置へ送るために、ときどきは描く)
  function cover() {
    if (G.mode !== "load") return false;
    const now = performance.now(), gl = S.renderer.getContext(), f = L.sync;
    if (L.fin) return false;
    if (f && f !== 1) { if (gl.clientWaitSync(f, 0, 0) === gl.TIMEOUT_EXPIRED) return true; gl.deleteSync(f), (L.sync = null), (L.drawAt = now + 1500); }
    if (f === 1) return (L.sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null), gl.flush(), true; // 前のコマで描いた分に、しるしを付ける
    if (now < (L.drawAt || 0)) return true;
    return (L.drawAt = now + 1500), (L.sync = 1), false;
  }

  // ---------- レース ----------
  // スタートの列に並べる
  function line() {
    x.kt_start(sel.cls, LAPS, sel.bike, sel.look, (Math.random() * 1e6) | 0, 7, 0);
    cast.forEach((k, i) => x.kt_cast(i + 1, k, CAST[k][0]));
    for (const b of B) (b.dl = null), (b.ck = null);
  }
  function go() {
    line(), hazard(), hud.mapInit(), P.begin(!L.again), (G.fadeTo = 0), (K.a = 1), (K.sh = 0);
    if (ld) ld.done(), (ld = null);
  }
  // はじめから: 暗くして、スタートの場所の街を読み直してから、もう一度
  function again() {
    P.close(), au.unlock(), au.hold(false), au.music(null, { out: 0.3 }), hud.show(false), hud.say(""), hud.banner("");
    (G.fadeTo = 1), (G.then = () => { C.restart(), (G.mode = "load"), (G.ph = -1), (L.free = L.fin = L.drawAt = 0), (L.sync = null), (L.again = true), (ld = hud.loading()), line(), x.kt_step(1 / 60, 0, 0, 0, 0), see(); });
  }
  // C++ の答えを読む
  function see() {
    (V = P.view()), (rc = P.racers());
    for (const r of R) { const o = r.i * 16, w = road.wide(rc[o + 3]); (r.s = rc[o + 3]), (r.d = rc[o + 4]), (r.v = rc[o + 11]), (r.fin = rc[o + 8] > 0), (r.off = (w.L + w.R) / 2 - r.d); }
  }
  // 街の車・自転車の人・歩く人・落ちてくる物の場所を C++ へ
  // 街の車や人 e の、いま見えている場所を、選手の道の上の場所(道のり ks・まん中から右へ kd)に直す。角では、車の線と選手の線の曲がり方がちがう
  function spot(e) {
    const f = P.f32, b = x.kt_ptr(9) >> 2, p = e.obj.position, i0 = clamp(Math.round(e.along) - 8, 0, road.n - 1), i1 = Math.min(road.n - 1, i0 + 16);
    let m = 1e9, k = i0;
    for (let i = i0; i <= i1; i++) { const q = b + i * 19, D = (f[q] - p.x) ** 2 + (f[q + 2] - p.z) ** 2; if (D < m) (m = D), (k = i); }
    const q = b + k * 19, dx = p.x - f[q], dz = p.z - f[q + 2], h = Math.hypot(f[q + 3], f[q + 5]) || 1, ok = m < 400;
    if (ok) (e.ks = k + clamp((dx * f[q + 3] + dz * f[q + 5]) / h, -1, 1)), (e.kd = (dz * f[q + 3] - dx * f[q + 5]) / h);
    else { const w = road.wide(e.along); (e.ks = e.along), (e.kd = (w.L + w.R) / 2 - e.off); } // まだ場所が決まっていない
    if (e.kind === "car") { // 道の向きから、右へどれだけ(ラジアン)向いているか。前後ろは区別しない
      const Q = e.obj.quaternion, X = 1 - 2 * (Q.y * Q.y + Q.z * Q.z), Z = 2 * (Q.x * Q.z - Q.w * Q.y), a = X * f[q + 3] + Z * f[q + 5], c = X * f[q + 6] + Z * f[q + 8];
      e.ky = ok ? Math.atan2(a < 0 ? -c : c, Math.abs(a)) : 0;
    }
    if (e.kind === "ped") { // 左の柵の線から、外へ何m離れているか(- は内側)
      const i = Math.max(1, Math.min(road.n - 2, Math.round(e.ks))) * 19 + b, w = (o) => f[i + o + 12] + f[i + o + 15];
      e.kw = -e.kd - (e.out ? Math.max(w(-19), w(0), w(19)) : Math.min(w(-19), w(0), w(19)));
    }
  }
  function movers() {
    P.mem();
    const f = P.f32, o = x.kt_ptr(45) >> 2, me = R[0].s;
    let n = 0;
    mvE.length = 0;
    const put = (e, ...q) => { const k = o + n * 8; for (let i = 0; i < 6; i++) f[k + i] = q[i]; (f[k + 6] = 0), (f[k + 7] = q[6] || 0), (mvE[n++] = e); };
    if (!WR)
      for (const e of S.Traffic.list()) {
        if (e.off == null || n >= 40) continue;
        const car = e.kind === "car", z = car && (e.obj.userData.size || [4.8, 2.5]);
        spot(e);
        put(e, car ? 1 : e.kind === "bike" ? 2 : 3, e.ks, e.kd, (e.cv || 0) * e.dir, z ? z[1] / 3 : 0.3, z ? z[0] / 2.5 : 0.3, car ? e.ky : 0);
      }
    else if (Hazard.on())
      for (const e of Hazard._st().E) {
        if (!e.on || n >= 40 || Math.abs(e.along - me) > 260) continue;
        const k = e.K;
        if (e.st ? e.kind === "lava" && e.t > k.hot : e.T - e.t > 1.4) continue; // 冷えた溶岩・まだ上のほうにある物は、よけない
        const q = e.st ? k.hitR : k.rad;
        put(e, 4, e.along, e.side - SIDE, 0, q, q, e.blind || 0);
      }
    x.kt_movers(n);
  }
  // C++ が「当たった」と印を付けた車や人は、止まる・ゆっくりになる(js/city.js の Traffic が見る)
  function hits() {
    P.mem();
    const f = P.f32, o = x.kt_ptr(45) >> 2, now = C.sim.t;
    mvE.forEach((e, i) => {
      const h = f[o + i * 8 + 6];
      if (!(h > 0) || WR) return;
      if (e.kind === "car") (h > 1 ? (e.raceHold = now + 2.5) : (e.raceSlow = now + 0.8)), (e.hazT = now + 4);
      else e.raceHold = now + 1.2;
    });
  }
  // 毎コマのはじめ(js/city.js の loop から): 計算を進める
  function tick(real) {
    const s = C.sim, a = C.camera.aspect;
    if (a !== asp) (asp = a), x.kt_aspect(a), L.spots && hud.mapInit();
    (G.fade += clamp(G.fadeTo - G.fade, -real / 0.35, real / 0.35)), (fd.style.opacity = G.fade);
    if (G.fade >= 1 && G.then) { const f = G.then; (G.then = null), f(); }
    P.pad();
    if (G.hold) return;
    if (!s.paused) s.t += real;
    roads(G.mode === "load" ? 20 : 1.2);
    if (G.mode === "load") { wait(); if (G.mode === "load") return; }
    const dt = clamp(real, 0.001, 0.1);
    movers(), x.kt_step(dt, G.then ? 0 : P.steer(), G.then ? 0 : (G.btn = P.buttons()), opt.assist, opt.auto), hits(), see(), P.tick(V, rc, dt);
    WR ? rocks(dt) : walls();
    au.update(V, { menu: false, run: G.ph >= 1 && (G.ph < 3 || V[25] < 4), ped: P.pedal(V), crowd: 0, rain: !WR && C.timeMode() === "rain" ? 1 : 0 }, dt);
    (s.along = clamp(R[0].s, 0, road.n - 2)), (s.v = Math.abs(R[0].v)), (s.rAlong = R[1].s), (s.rV = Math.abs(R[1].v)), (s.done = false);
  }

  // ---------- 空中の自分に当てる光 ----------
  // 夜の街や溶岩の前では、暗い色のウェアが背景にまぎれて、車体の向きが見えない。飛んでいる間だけ、カメラの少し上からの光を1つ足す
  const keyU = { uKeyC: { value: null }, uKeyD: { value: null } }, keyed = new WeakSet(), KEYW = { day: 0, dusk: 0.5, night: 1, rain: 1 };
  function keyMats(g) {
    g.traverse((o) => {
      if (!o.isMesh) return;
      for (const m of [].concat(o.material)) {
        if (!m || keyed.has(m) || !(m.isMeshStandardMaterial || m.isMeshLambertMaterial)) continue;
        const ob = m.onBeforeCompile, k = "key|" + m.customProgramCacheKey();
        keyed.add(m), (m.needsUpdate = true), (m.customProgramCacheKey = () => k);
        m.onBeforeCompile = (sh, r) => {
          ob.call(m, sh, r), Object.assign(sh.uniforms, keyU);
          sh.fragmentShader = "uniform vec3 uKeyC, uKeyD;\n" + sh.fragmentShader.replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
            #ifdef RE_Direct
            if (uKeyC.r > 0.0) { IncidentLight kL; kL.color = uKeyC; kL.direction = uKeyD; kL.visible = true; RE_Direct(kL, geometry, material, reflectedLight); }
            #endif`);
        };
      }
    });
  }
  function keyLight(dt) {
    keyU.uKeyC.value ||= new C.THREE.Color(0, 0, 0), keyU.uKeyD.value ||= new C.THREE.Vector3(0.38, 0.6, 0.7).normalize();
    const t = (V[57] ? 1 : 0) * (WR ? 1 : KEYW[C.timeMode()] || 0);
    (K.key = t + ((K.key || 0) - t) * Math.exp(-dt * 6)) < 0.004 && (K.key = 0);
    keyU.uKeyC.value.setRGB(1, 0.96, 0.9).multiplyScalar(3.6 * K.key);
  }

  // ---------- 8人の場所と姿勢 ----------
  // C++ の道の高さと、いま画面に出ている道の高さは、少しちがうことがある(高さのデータが、あとから届くため)。差 dl を、なめらかに足す
  function place(real) {
    if (!V) return C.riderPos(20, 0);
    P.mem();
    const dt = G.hold ? 0 : real, f = P.f32, o = x.kt_ptr(46) >> 2, q = 1 - Math.exp(-dt * 12);
    for (let i = 0; i < 8; i++) {
      const a = o + i * 28, b = B[i], X = f[a + 9], Z = f[a + 11], e = top(X, Z) - f[a + 22], near = Math.abs(e) < 0.6, v = Math.abs(rc[i * 16 + 11]);
      const dc = b.ck == null ? 0 : f[a + 24] - b.ck, c = dc > 0 && dc < 2 ? dc : 0, dyn = (b.dyn ||= {});
      (b.dl = b.dl == null ? (near ? e : 0) : near ? b.dl + (e - b.dl) * q : b.dl), (b.ck = f[a + 24]);
      b.g.position.set(X, f[a + 10] + b.dl, Z);
      b.g.quaternion.setFromRotationMatrix(tmp.m.makeBasis(tmp.a.set(f[a + 6], f[a + 7], f[a + 8]), tmp.b.set(f[a + 3], f[a + 4], f[a + 5]), tmp.c.set(-f[a], -f[a + 1], -f[a + 2])));
      (b.grip = f[a + 12]), (dyn.stand = f[a + 13]), (b.g.visible = f[a + 23] > 0);
      if (i) { if (b.g.visible && dt > 0) b.cpu ? b.cpu.pose(c, (v * dt) / 0.34, b) : b.pose(c, (v * dt) / 0.34); }
      else (b.cadO = dt > 0 ? c / dt : 0), C.gb(dt, c > 1e-5, v, f[a + 13] > 0.5) || b.pose(c, (v * dt) / 0.34);
      // 転んだ乗り手は、自転車から投げ出される(場所と手足の行き先は C++ が決める)
      const r = (x.kt_ptr(52) >> 2) + i * 28;
      if (f[r + 26] > 0 && b.g.visible && (dt > 0 || !i)) {
        const W = tmp.m.makeBasis(tmp.a.set(f[r + 6], f[r + 7], f[r + 8]), tmp.b.set(f[r + 3], f[r + 4], f[r + 5]), tmp.c.set(-f[r], -f[r + 1], -f[r + 2])).setPosition(f[r + 9], f[r + 10] + b.dl, f[r + 11]), k = f[r + 12] * f[r + 12] * (3 - 2 * f[r + 12]);
        b.g.updateWorldMatrix(true, false), i ? b.cpu && b.cpu.thrown(b.g, W, f, r + 13, k) : View3D.thrown(null, b.g, W, f, r + 13, k);
      }
    }
    keyLight(dt);
    const m = (x.kt_ptr(9) >> 2) + clamp(Math.floor(R[0].s), 0, road.n - 2) * 19, h = Math.hypot(f[m + 3], f[m + 5]) || 1, g = B[0].g.position;
    return { x: g.x, y: f[o + 22] + B[0].dl, z: g.z, tx: f[m + 3] / h, tz: f[m + 5] / h };
  }

  // 8人の足もと(雨の夜の、タイヤの水しぶき): [x, y, z, 地面からの高さ, 向き x, z, 速さ] × 8
  const SPR = new Float32Array(56);
  function spray() {
    if (!V) return null;
    const f = P.f32, o = x.kt_ptr(46) >> 2;
    for (let i = 0; i < 8; i++) {
      const a = o + i * 28, h = Math.hypot(f[a + 6], f[a + 8]) || 1; // 6〜8: 自転車の前の向き
      SPR.set([f[a + 9], f[a + 10] + (B[i].dl || 0), f[a + 11], f[a + 23] > 0 ? f[a + 10] - f[a + 22] : 9, f[a + 6] / h, f[a + 8] / h, Math.abs(rc[i * 16 + 11])], i * 7);
    }
    return SPR;
  }

  // ---------- カメラ ----------
  function camera(real, p) {
    const cam = C.camera, H = City._H;
    if (!V) { // 道の形ができるまで(読みこみの画面の下)
      cam.position.set(p.x - p.tx * 5, H(p.x - p.tx * 5, p.z - p.tz * 5) + 1.9, p.z - p.tz * 5), cam.lookAt(p.x + p.tx * 8, p.y + 1, p.z + p.tz * 8), (cam.fov = 62), cam.updateProjectionMatrix();
      return;
    }
    if (first(real)) return;
    P.mem();
    const f = P.f32, o = x.kt_ptr(46) >> 2, dl = B[0].dl || 0, hx = f[o + 9], hy = f[o + 10] + dl + 1.45, hz = f[o + 11], ex = V[0], ey = V[1] + dl, ez = V[2], near = Math.hypot(ex - hx, ez - hz) < 45;
    let a = 1;
    if (!WR) {
      S.CamHit.update(p.x, p.z, real);
      if (near) a = Math.max(0.22, S.CamHit.clip(hx, hy, hz, ex, ey, ez, V[4], V[6], 0.3, 0.35)); // 建物の壁がじゃまをしたら、選手のほうへ寄る
    }
    K.a += (a - K.a) * (1 - Math.exp(-real * (a < K.a ? 20 : 3.5)));
    const k = near ? K.a : 1, sh = K.sh * (calm.matches ? 0.2 : 1);
    cam.position.set(hx + (ex - hx) * k, hy + (ey - hy) * k, hz + (ez - hz) * k);
    if (sh > 0.01) { const t = V[27]; (cam.position.y += Math.sin(t * 71) * 0.07 * sh), (cam.position.x += Math.sin(t * 53 + 1) * 0.05 * sh); K.sh *= Math.exp(-real * 4.5); }
    if (!WR) cam.position.y = Math.max(cam.position.y, H(cam.position.x, cam.position.z) + 0.35);
    cam.quaternion.setFromRotationMatrix(tmp.m.makeBasis(tmp.a.set(V[4], V[5], V[6]), tmp.b.set(V[8], V[9], V[10]), tmp.c.set(-V[12], -V[13], -V[14])));
    (cam.fov = V[3] * RAD), (cam.near = 0.3), cam.updateProjectionMatrix();
  }
  // 自分の目(opt.view 1)・ハンドルの上(2)からの視点。ジャンプ台から飛んでいるとき・転んだとき・後ろを見るとき・ゴールのあとは、うしろからの視点
  function first(real) {
    P.mem();
    const v = opt.view, f = P.f32, o = x.kt_ptr(46) >> 2, g = B[0].g, cam = C.camera, D = typeof View3D !== "undefined" ? View3D : null, { p: E, l, e, q } = tmp;
    K.fw = f[o + 26] > 0 || V[57] ? 0.35 : Math.max(0, (K.fw || 0) - real); // 着地で沈みこむ間は、まだ戻さない(自分の腕が、目の前を横切るため)
    const yes = v > 0 && (G.ph === 1 || G.ph === 2) && !K.fw && !V[63];
    if (D && D.hideHead && K.hid !== (yes && v === 1)) D.hideHead((K.hid = yes && v === 1));
    if (D && D.brightHands) D.brightHands(yes);
    if (!yes) return (K.fp = 0), false;
    g.updateWorldMatrix(true, false);
    let ok = null;
    if (v === 1) ok = D && D.eyeWorld ? D.eyeWorld(E) : null;
    else {
      const bk = D && D.fitBike ? D.fitBike() : null, bg = D && D.bikeObj ? D.bikeObj() : null; // ハンドルの付け根から、11cm後ろ・15cm上
      if (bk && bk.barClamp && bg && bg.parent) bg.updateWorldMatrix(true, false), (ok = E.set(bk.barClamp.x - 0.11, bk.barClamp.y + 0.15, 0).applyMatrix4(bg.matrixWorld));
    }
    if (!ok) g.localToWorld(v === 1 ? E.set(0.42, 1.52, 0) : E.set(0.5, 1.2, 0));
    g.worldToLocal(E);
    if (v === 1) (E.z *= 0.35), (E.x -= 0.24 + 0.04 * f[o + 12]), (E.y += 0.12); // 目から、頭のすぐ後ろへ下げる(手とハンドルが画面に入るように)
    const first = K.fp !== v;
    first ? (l.copy(E), (K.fp = v), (K.roll = 0), (K.fa = 0)) : l.lerp(E, 1 - Math.exp(-real * 28));
    // 小さく跳ねている間(空中)は、自転車といっしょに傾かない
    const air = f[o + 27] >= 0 ? 1 : 0, X = f[o + 6], Y = f[o + 7], Z = f[o + 8], wrap = (r) => Math.atan2(Math.sin(r), Math.cos(r));
    K.fa += (air - K.fa) * (1 - Math.exp(-real * 9));
    const yaw = Math.atan2(-Z, X), yawC = Math.atan2(-V[14], V[12]), k = K.fa;
    K.roll += (Math.asin(clamp(f[o + 1], -1, 1)) * (v === 1 ? 0.5 : 0.8) * (1 - k) - K.roll) * Math.min(1, real * 10);
    g.localToWorld(cam.position.copy(l));
    if (k > 0.01) { // 同じ目の高さ・前後のまま、向きだけ、進む向きにそろえる
      const h = l.x / (Math.hypot(V[12], V[14]) || 1);
      cam.position.lerp(tmp.a.set(f[o + 9] + V[12] * h, f[o + 10] + (B[0].dl || 0) + l.y, f[o + 11] + V[14] * h), k);
    }
    e.set(calm.matches ? 0 : K.roll, yaw + wrap(yawC - yaw) * k, Math.asin(clamp(Y, -1, 1)) * (1 - k), "YXZ"), cam.quaternion.setFromEuler(e);
    e.set(v === 1 ? -0.4 : -0.17, -Math.PI / 2, 0, "YXZ"), cam.quaternion.multiply(q.setFromEuler(e));
    const wide = 2 * Math.atan(Math.tan(70 / 2 / RAD) / Math.max(0.3, cam.aspect || 1)) * RAD; // 縦長の画面でも、横に70度は入るように
    (cam.fov = Math.min(92, Math.max((v === 1 ? 80 : 68) + Math.min(8, Math.abs(R[0].v) * 0.3), wide))), (cam.near = 0.06), cam.updateProjectionMatrix();
    return true;
  }

  // ---------- 毎コマの絵(カメラを決めたあと・描く前) ----------
  function draw(real, p) {
    if (!V) return;
    const dt = G.hold ? 0 : real, m = WR ? "magma" : C.timeMode();
    if (m !== tm) (tm = m), parts.light(...LIGHT[m]);
    parts.frame(V[27], { v: [V[16], V[17], V[18]], sh: 1 / 60 });
    // 柵: 道の外へ続いている所(横の道の入口・交差点)を閉じる。自分のまわりだけを、走りながら並べ直す
    if (!WR && (L.fenceT += real) > (L.fence === 2 ? 0.12 : 1.5) && (L.fence || !(Math.abs(R[0].s - parts.fs) < 100))) (L.fenceT = 0), (L.fence = false), parts.fences(R[0].s, (X, Z) => { const k = S.Roads.kindAt(X, Z); return k === 0 || k === 1 || k === 4; });
    if (WR && Hazard.on()) Hazard.frame(C.sim, dt);
    blur(real), city(real, p);
  }
  // 速さのぶれ(js/post.js): 速いほど・ダッシュの間ほど、画面のはしが流れる
  function blur(real) {
    if (typeof Post === "undefined" || !Post.motion) return;
    let w = 0;
    if (MBLUR && !G.hold && G.ph === 2 && !V[63] && !(P.f32[(x.kt_ptr(46) >> 2) + 26] > 0)) w = Math.min(0.075, 0.04 * Math.pow(clamp((R[0].v - 8) / 16, 0, 1), 1.2) + 0.03 * V[19]) * (calm.matches ? 0.35 : 1);
    K.blur += (w - K.blur) * Math.min(1, real * 5);
    if (!w && K.blur < 0.002) K.blur = 0;
    const g = B[0].g, e = g.matrixWorld.elements;
    Post.motion(K.blur, e[0], e[1], e[2], K.fp ? 0.9 : C.camera.position.distanceTo(g.position) + 1.2);
  }
  // 街の音(js/rideaudio.js): 近くの車・踏切・電車・鳥や虫。走る音は KT.Audio が出すので、速さは 0 で渡す
  function city(real, p) {
    if (WR || G.mode === "load" || typeof RideAudio === "undefined" || !au.ac || au.ac.state !== "running" || (L.cityT = (L.cityT || 0) + real) < 0.05) return;
    L.cityT = 0;
    (L.city ||= RideAudio.create(au.ac, au.sfx)).update(C.ambience(p), true);
  }

  // ---------- マグマの谷: 落ちてくる隕石・岩・溶岩(js/hazard.js) ----------
  function hazard() {
    if (!WR) return;
    Hazard.stop();
    if (hzR) C.scene.remove(hzR), hzR.traverse((o) => o.geometry && o.geometry.dispose());
    (hzR = new C.THREE.Group()), C.scene.add(hzR);
    HR = R.map((r) => ({ i: r.i, along: r.s, side: r.d + SIDE, v: 0, crash: false, invT: 0, towT: 0, lo: 0.3, hi: 6.9, aggr: 0.6, tSide: 0, bk: { steer: 1 }, pushV: 0, wobT: 0, fin: false }));
    // 落とさない所: 大ジャンプ・ジャンプ台・箱の列・ダッシュ板のまわり
    const no = [];
    for (const j of WR.jumps) no.push([j.k0 - 30, j.l1 + 40]);
    P.mem();
    const f = P.f32, list = (k, n, fn) => { const o = x.kt_ptr(k) >> 2; for (let i = 0; i < x.kt_num(k); i++) if (f[o + i * n] > 0) no.push(fn(o + i * n)); };
    list(47, 6, (o) => [f[o] - 20, f[o + 1] + 40]), list(49, 4, (o) => [f[o] - 5, f[o] + 15]), list(41, 7, (o) => [f[o] - 7, f[o] + 7]);
    Hazard.start({
      C, root: hzR, WR, R: () => HR, rnd: Math.random, out: (r) => r.fin, miss: () => 0.05,
      busy: (al) => no.some((q) => al > q[0] && al < q[1]),
      hit: (r, k) => !!x.kt_hit(r.i, k === "meteor" ? 1 : 0, -1, 0), mulV: (r, k) => x.kt_mulv(r.i, k),
      snd: (n, k = 1) => { const q = HSND[n]; q && au.play(q[0], { g: q[1] * k, r: q[2] }); },
      pop: (t, c) => hud.toast(t, c), tell: (t, u, c) => G.ph === 2 && (hud.toast(t, c), true),
      shake: (k) => (K.sh = Math.max(K.sh, k)), dmg() {}, mark() {}, burst() {}, burn() {},
    });
  }
  function rocks(dt) {
    P.mem();
    const f = P.f32, o = x.kt_ptr(46) >> 2;
    for (const r of R) { const h = HR[r.i]; (h.along = r.s), (h.side = r.d + SIDE), (h.v = r.v), (h.fin = r.fin), (h.crash = f[o + r.i * 28 + 26] > 0); }
    if (G.ph === 2) Hazard.step(C.sim, dt);
    else if (G.ph >= 3) Hazard.coast(dt);
    for (const h of HR) if (h.pushV) x.kt_push(h.i, h.pushV), (h.pushV = 0); // 爆風で横へ
  }

  // ---------- js/city.js の車・人・電車が使うもの ----------
  // 左のはしのジャンプ台の、右のはし(地図の線から左へ何m)。台のない所は null。車は、これより右を通る
  function block(al) {
    if (!x || !L.spots) return null;
    const f = new Float32Array(x.memory.buffer), o = x.kt_ptr(47) >> 2;
    for (let i = 0; i < x.kt_num(47); i++) { const k = o + i * 6; if (al > f[k] - 4 && al < f[k + 1] + 2) { const w = road.wide(al); return (w.L + w.R) / 2 - f[k + 3]; } }
    return null;
  }
  return {
    on: () => on, load, start, msg, fail: (h) => hud && hud.error(h + (MAGMA ? "" : '<br><br><a href="street.html?setup">道のりを選び直す</a>')), tick, place, camera, draw, block, cover,
    held: () => G.mode === "load", frozen: () => !!G.hold, spray, waiting: () => G.mode === "load" || G.ph < 2, chase: () => !K.fp,
    racers: () => R, wide: (al) => road.wide(al), lim: (al, dir, far) => road.lim(al, dir, far), outer: (al) => road.outer(al), dirty: (a0, a1) => road && road.dirty(a0, a1), where: (t) => hud.where(t), objs: () => [...B.map((b) => b.g), parts.root],
    _st: () => ({ G, P, x, S, C, road, parts, B, R, L, K, hud, au, sel, opt, V, rc, HR, mvE }),
  };
})();
