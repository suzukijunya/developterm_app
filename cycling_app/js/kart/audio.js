// 音。効果音は C++(kart/src/sound.cpp)が計算して作り、曲は js/bgm.js の BgmEngine で鳴らす。音のファイルは使わない。曲はすべてオリジナル
(() => {
  const KT = (window.KT ||= {});
  // 番号の順は kart/src/sound.h の enum Snd と同じ
  const SND = "COUNT GO HOP LAND SPLASH TURBO1 TURBO2 TURBO3 BOOST PAD COIN BOX TICK ITEM THROW HIT WALL BUMP TRICK CRASH FALL RESCUE LAP FINAL WIN GOAL WARN BOOM CHARGE1 CHARGE2 CHARGE3 BLOCK GUST BELL STALL UP DOWN THUNDER UI OK BACK FIRE ICE rain wind tyre skid wheel chain crowd water train star".split(" ");
  const LOOPS = SND.filter((s) => s === s.toLowerCase());
  const SR = 44100, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mix = (a, b, t) => a + (b - a) * t;
  // 出来事の番号(sim.h の enum Ev と同じ順)
  const EV = (KT.EV = Object.fromEntries("COUNT GO HOP LAND TURBO BOOST PAD COIN BOX ROULETTE ITEM USE HIT WALL BUMP TRICK FLY FALL RESCUE LAP FINISH WARN THROW BOOM CHARGE BLOCK WIND BELL STALL SLIP RANK SPLASH THUNDER ALLDONE STICK CRASH THUD".split(" ").map((k, i) => [k, i])));
  const IT = (KT.IT = Object.fromEntries("NONE GEL GEL3 BOTTLE BOTTLE3 FIRE CONE CONE3 IMO BELL BUBBLE HELM TRAIN WIND COMET COINS".split(" ").map((k, i) => [k, i])));

  // ---------- 曲 ----------
  const RACE = {
    id: "kart-race", name: "雨あかりハイウェイ", bpm: 156, vol: 0.5, swing: 0.05,
    mix: { drums: 0.95, bass: 1, lead: 1, pad: 1, pluck: 1, duck: 0.45, leadRev: 0.3 },
    fx: { cut: 3200, fb: 0.26, dly: 0.2 },
    inst: {
      kick: { hi: 170, lo: 48, dec: 0.2 },
      bass: { type: "sawtooth", base: 30, cut: 480, env: 1700, q: 5, v: 0.3, sub: 0.5 },
      pluck: { type: "square", base: 61, cut: 2300, q: 1.2, dec: 0.17, v: 0.075 },
      lead: { types: ["sawtooth", "square"], cut: 3600, detune: 6, v: 0.105, vib: 16, rel: 0.1 },
      pad: { type: "sawtooth", base: 54, cut: 1700, v: 0.036, detune: 10, atk: 0.15 },
    },
    drums: {
      cnt: { k: "x...x...x...x...", s: "....g.......g.gg", h: "..o...o...o...o.", p: "gggggggggggggggg" },
      mv: { k: "x.......x.......", h: "x.g.x.g.x.g.x.g.", p: "g.g.g.g.g.g.g.g.", r: "x..............." },
      main: { k: "x.....x.x.....x.", s: "....x..g....x..g", h: "x.xgx.xgx.xgx.o." },
      pre: { k: "x...x...x...x...", s: "....x.......x...", c: "....x.......x...", h: "..x...x...x...x.", p: "gggggggggggggggg" },
      cho: { k: "x...x...x...x.x.", s: "....x..g....x...", c: "....x.......x...", h: "x.o.x.o.x.o.x.o.", p: "..g...g...g...g." },
      solo: { k: "x..x..x...x.x...", s: "....x..g.g..x...", h: "xgxgxgxgxgxgxgxo" },
      fill: { k: "x...x...x...x...", s: "x..xx..xx.x.xxXX", h: "x.x.x.x........." },
      roll: { k: "x...x...x...x...", s: "x.x.x.x.xxxxXXXX", h: "x.x.x.x.x.x.x.x." },
      brk: { h: "x...x...x...x.x.", r: "x.......x.......", p: "g.g.g.g.g.g.g.g." },
    },
    hot: { k: "x...x...x...x.x.", s: "......g.......g.", h: "xxoxxxoxxxoxxxox", r: "x.......x.......", p: "gggggggggggggggg" },
    bass: { funk: "x..x..o.x.x.5.7.", drive: "x.xox.xox.xox.5o", pre: "x...x...x...x.5.", long: "x-------x---5---" },
    arps: {
      comp: ["c", null, null, "c", null, null, "c", null, null, null, "c", null, null, "c", null, null],
      run: [0, null, 2, null, 1, null, 3, null, 2, null, 4, null, 3, null, 5, null],
      off: [null, null, "c", null, null, null, "c", null, null, null, "c", null, null, null, "c", null],
    },
    melodies: {
      verse: { bars: ["F#5 . E5 F#5 . A5 . F#5", "E5 . D5 E5 . F#5 - .", "E5 . D5 B4 . D5 . E5", "C#5 - - - . . E5 .", "F#5 . E5 F#5 . A5 . C#6", "B5 . A5 F#5 . D5 - .", "C#5 . F5 G#5 . B5 . A5", "G#5 - - F5 - - C#5 ."] },
      pre: { bars: ["D5 - F#5 - A5 - - F#5", "E5 - G#5 - B5 - - .", "E5 - G#5 - B5 - A5 G#5", "A5 - - - F#5 - - .", "D5 - F#5 - B5 - A5 F#5", "E5 - G#5 - C#6 - B5 G#5", "A5 - B5 - C#6 - D6 -", "E6 - - - B5 - - ."] },
      cho: { bars: ["A5 - - F#5 A5 - B5 C#6", "B5 - G#5 - E5 - - .", "F#5 - - D5 F#5 - G#5 A5", "G#5 - E5 - C#5 - - .", "A5 - - F#5 A5 - B5 C#6", "E6 - C#6 - B5 - A5 B5", "C#6 - B5 A5 - F#5 - A5", "A5 - - - - - . ."] },
      solo: {
        res: 1,
        bars: [
          "F#5 - A5 B5 C#6 - B5 A5 B5 - A5 F#5 E5 - F#5 -", "D5 - F#5 A5 B5 - A5 F#5 D6 - C#6 B5 A5 - F#5 -", "G#5 - B5 - D6 - - B5 C#6 - B5 G#5 F#5 - E5 -", "C#5 E5 A5 C#6 E6 - - - C#6 - B5 A5 B5 - C#6 -",
          "D6 - C#6 A5 F#5 - A5 - D6 - C#6 A5 F#5 - E5 -", "D5 F#5 B5 D6 F#6 - - - E6 - D6 B5 C#6 - D6 -", "F6 - - C#6 G#5 - B5 - C#6 - D6 - C#6 - B5 -", "G#5 B5 C#6 F6 G#6 - - - - - - - . . . .",
        ],
      },
    },
    sections: {
      cnt: { bars: 2, chords: ["C#7"], drums: "cnt", bass: "pre", arp: "off", sweep: [0.12, 1], riser: true, hot: false }, // カウントダウンの間(2小節)。終わるとちょうどスタート
      A: { bars: 8, chords: ["F#m7", "Bm7", "E9", "Amaj7", "Dmaj7", "Bm7", "C#7", "C#7"], drums: "main", bass: "funk", arp: "comp", lead: "verse", crash: true, fill: "fill", padV: 0.7 },
      B: { bars: 8, chords: ["Dmaj7", "E", "C#m7", "F#m7", "Bm7", "C#m7", "Dmaj7", "E"], drums: "pre", bass: "pre", arp: "off", lead: "pre", fill: "roll", riser: true },
      C: { bars: 8, chords: ["Dmaj7|E", "C#m7|F#m7", "Bm7|E", "Amaj7|A7", "Dmaj7|E", "C#m7|F#m7", "Bm7|E", "Amaj7"], drums: "cho", bass: "drive", arp: "run", lead: "cho", crash: true, fill: "fill", cut: 1.35, padV: 1.1 },
      brk: { bars: 4, chords: ["Dmaj7", "C#m7", "Bm9", "C#7"], drums: "brk", bass: "long", arp: "run", cut: 0.7, riser: true, padV: 1.3 },
      D: { bars: 8, chords: ["F#m7", "Bm7", "E9", "Amaj7", "Dmaj7", "Bm7", "C#7", "C#7"], drums: "solo", bass: "drive", arp: "comp", lead: "solo", crash: true, fill: "roll", cut: 1.2, padV: 0.8 },
    },
    form: ["cnt", "A", "B", "C", "brk", "D", "B", "C", "C"],
    loopFrom: 1,
  };
  // コースの紹介(9秒): 1小節1.5秒 × 6
  const INTRO = { ...RACE, id: "kart-intro", bpm: 160, sections: { mv: { bars: 6, chords: ["F#m9", "Dmaj7", "Bm9", "E9", "Amaj7", "C#7"], drums: "mv", bass: "long", arp: "run", sweep: [0.2, 1], riser: true, hot: false } }, form: ["mv"], loopFrom: 0 };
  const LAST = { ...RACE, id: "kart-last", bpm: 168, form: ["C", "D", "B", "C", "A", "B"], loopFrom: 0 }; // 最後の1周: 速く、サビから
  const MENU = {
    id: "kart-menu", name: "雨やどり", bpm: 92, vol: 0.5, swing: 0.2,
    mix: { drums: 0.6, bass: 0.9, lead: 0.9, pad: 1.15, pluck: 1.1, duck: 0.7, padRev: 0.6, leadRev: 0.6 },
    fx: { cut: 1500, fb: 0.36, dly: 0.3 },
    inst: {
      kick: { hi: 120, lo: 46, dec: 0.22 },
      bass: { type: "triangle", base: 33, cut: 420, env: 300, q: 1.5, v: 0.36, sub: 0.35 },
      pluck: { type: "triangle", base: 57, cut: 2100, q: 0.8, dec: 0.42, v: 0.1 },
      lead: { types: ["triangle", "sine"], cut: 2600, detune: 4, v: 0.12, vib: 11, atk: 0.03, rel: 0.35 },
      pad: { type: "sawtooth", base: 52, cut: 1050, v: 0.036, detune: 9, atk: 0.5, rel: 0.8 },
    },
    drums: { lo: { k: "x.....x...x.....", s: "....x.......x..g", h: "x.g.x.g.x.g.x.g." }, thin: { h: "x.g.x.g.x.g.x.g.", r: "x..............." }, fill: { k: "x.....x...x...x.", s: "....x..g..x.x.g.", h: "x.g.x.g.x......." } },
    hot: {},
    bass: { a: "x-----o-..x-5---", long: "x-----------5---" },
    arps: { ep: ["c", null, null, null, null, null, 2, null, null, null, "c", null, null, 3, null, null], slow: [0, null, null, 2, null, null, 3, null, 1, null, null, 2, null, null, 4, null] },
    melodies: { a: { bars: ["F#5 - - - - E5 C#5 -", "E5 - - - - - . .", "D5 - - F#5 - - A5 -", "G#5 - - - F#5 - . .", "C#5 - - - E5 - - A5", "G#5 - - - - - . .", "F#5 - E5 - D5 - C#5 -", "B4 - - - - - . ."] } },
    sections: {
      I: { bars: 4, chords: ["Dmaj7", "C#m7", "Bm9", "E9"], drums: "thin", bass: "long", arp: "slow", sweep: [0.3, 1] },
      A: { bars: 8, chords: ["Dmaj7", "C#m7", "Bm9", "E9", "Amaj7", "F#m9", "Bm9", "E9"], drums: "lo", bass: "a", arp: "ep", lead: "a", fill: "fill" },
      B: { bars: 8, chords: ["Dmaj7", "C#m7", "Bm9", "E9", "Amaj7", "F#m9", "Bm9", "E9"], drums: "lo", bass: "a", arp: "slow", cut: 1.2, padV: 1.2, fill: "fill" },
    },
    form: ["I", "A", "B", "A"],
    loopFrom: 1,
  };
  KT.TRACKS = { intro: INTRO, race: RACE, last: LAST, menu: MENU };
  KT.COUNT_SEC = (60 / RACE.bpm) * 8; // カウントダウンの曲の長さ(2小節)

  class Audio {
    // opt: { music: 0〜1, sfx: 0〜1 }
    constructor(core, opt = {}) {
      this.core = core;
      this.opt = { music: 0.8, sfx: 0.9, ...opt };
      this.buf = {}, this.loop = {}, this.old = [], this.cur = null, this.want = null, this.ac = null;
      this.eye = [0, 0, 0], this.right = [1, 0, 0], this.warnT = 0, this.last = {};
    }
    // 効果音の元を作る。1つずつ作って、間で画面に手番を返す
    async build(progress = () => {}) {
      const x = this.core.x;
      let t = performance.now();
      for (let k = 0; k < SND.length; k++) {
        const n = x.kt_snd(k, SR), b = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: SR }), f = new Float32Array(x.memory.buffer, x.kt_ptr(43), n * 2), l = b.getChannelData(0), r = b.getChannelData(1);
        for (let i = 0; i < n; i++) (l[i] = f[2 * i]), (r[i] = f[2 * i + 1]);
        this.buf[SND[k]] = b;
        progress((k + 1) / SND.length);
        if (performance.now() - t > 12) await new Promise((ok) => setTimeout(ok)), (t = performance.now());
      }
      this.built = true;
      if (this.ac) this.loops();
    }
    // ブラウザは、キーかクリックのあとでないと音を出せない。最初の操作で呼ぶ
    unlock() {
      if (this.dead) return;
      if (!this.ac) {
        const C = window.AudioContext || window.webkitAudioContext;
        if (!C) return;
        const ac = (this.ac = new C({ latencyHint: "interactive" })), sr = ac.sampleRate, G = (v) => { const g = ac.createGain(); g.gain.value = v; return g; }; // sr は機械で違う(Mac は 48000 が多い)
        this.out = G(1);
        const lim = ac.createDynamicsCompressor();
        (lim.threshold.value = -8), (lim.knee.value = 6), (lim.ratio.value = 8), (lim.attack.value = 0.003), (lim.release.value = 0.16);
        this.out.connect(lim).connect(ac.destination);
        this.sfx = G(this.opt.sfx), this.sfx.connect(this.out);
        // 街の響き。屋根の下・トンネルでは強く。ConvolverNode は、機械と違う周波数のデータを受けとらない(エラーになる)ので、sr で作る
        const len = (sr * 1.7) | 0, ir = ac.createBuffer(2, len, sr), rv = ac.createConvolver(), hp = ac.createBiquadFilter();
        for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); let lp = 0; for (let i = 0; i < len; i++) { const t = i / sr; lp += (0.75 - 0.5 * (t / 1.7)) * (Math.random() * 2 - 1 - lp); d[i] = lp * Math.exp(-t / 0.36) * (i < 300 ? i / 300 : 1); } for (const [t, a] of [[0.021, 0.5], [0.034, 0.42], [0.053, 0.3], [0.079, 0.22]]) d[((t + c * 0.004) * sr) | 0] += a; }
        (rv.buffer = ir), (hp.type = "highpass"), (hp.frequency.value = 180);
        this.rev = G(0.2), this.rev.connect(hp).connect(rv).connect(this.sfx);
        this.amb = ac.createBiquadFilter(), (this.amb.type = "lowpass"), (this.amb.frequency.value = 16000), this.amb.connect(this.sfx); // 雨などの、まわりの音
        this.mus = G(this.opt.music), this.mus.connect(this.out);
        this.mst = BgmEngine.master(ac, this.mus, 0.8);
        if (this.built) this.loops();
        this.timer = setInterval(() => this.tick(), 50);
        if (this.want) this.music(this.want[0], this.want[1]);
      }
      if (this.ac.state !== "running" && !this.held) this.ac.resume().catch(() => {});
    }
    // 音の部品が失敗したら、音だけを切って、レースはそのまま続ける
    fail(e) {
      if (this.dead) return;
      (this.dead = true), (KT.errors ||= []).push("音: " + String(e?.stack || e)), clearInterval(this.timer);
      const ac = this.ac;
      (this.ac = null), (this.loop = {}), (this.old = []), (this.cur = this.want = null);
      try { ac?.close().catch(() => {}); } catch (_) {}
    }
    loops() {
      if (this.loop.rain) return;
      const ac = this.ac;
      for (const n of LOOPS) {
        const s = ac.createBufferSource(), g = ac.createGain(), f = ac.createBiquadFilter();
        (s.buffer = this.buf[n]), (s.loop = true), (g.gain.value = 0), (f.type = "lowpass"), (f.frequency.value = 18000);
        s.connect(f).connect(g).connect(n === "rain" || n === "crowd" ? this.amb : this.sfx);
        if (n === "crowd" || n === "skid" || n === "water") g.connect(this.rev);
        s.start(0, Math.random() * s.buffer.duration);
        this.loop[n] = { s, g, f, v: 0, r: 1 };
      }
    }
    setL(n, v, r = 1, k = 0.06) {
      const l = this.loop[n];
      if (!l) return;
      const t = this.ac.currentTime;
      if (Math.abs(v - l.v) > 0.003 || (v === 0 && l.v !== 0)) l.g.gain.setTargetAtTime(v, t, k), (l.v = v);
      if (Math.abs(r - l.r) > 0.004) l.s.playbackRate.setTargetAtTime(r, t, 0.05), (l.r = r);
    }
    // 効果音を1つ鳴らす。o.p: 世界の場所(離れるほど小さく、左右も分ける) o.g: 大きさ o.r: 高さ o.d: 遅れ(秒) o.rev: 響きの量
    play(n, o = {}) {
      const ac = this.ac, b = this.buf[n];
      if (!ac || !b || ac.state !== "running") return;
      let g = o.g ?? 1, pan = o.pan || 0;
      if (o.p) {
        const d = [o.p[0] - this.eye[0], o.p[1] - this.eye[1], o.p[2] - this.eye[2]], L = Math.hypot(...d);
        g *= 1 / (1 + Math.pow(Math.max(0, L - 4) / 9, 1.6)), (pan = clamp(((d[0] * this.right[0] + d[1] * this.right[1] + d[2] * this.right[2]) / Math.max(4, L)) * 0.8, -0.8, 0.8));
        if (g < 0.02) return;
      }
      const t = ac.currentTime + (o.d || 0);
      // 同じ音が重なりすぎないように(35ミリ秒に1つまで)
      if (this.last[n] !== undefined && Math.abs(t - this.last[n]) < 0.035) return;
      this.last[n] = t;
      const s = ac.createBufferSource(), v = ac.createGain();
      (s.buffer = b), (s.playbackRate.value = o.r || 1), (v.gain.value = g), s.connect(v);
      let e = v;
      if (pan && ac.createStereoPanner) (e = ac.createStereoPanner()), (e.pan.value = pan), v.connect(e);
      e.connect(this.sfx);
      if (o.rev !== 0) { const q = ac.createGain(); (q.gain.value = o.rev ?? 0.6), e.connect(q).connect(this.rev); }
      s.start(t);
    }
    ui(n) { this.unlock(), this.play(n, { g: n === "OK" ? 0.5 : 0.32, rev: 0.15 }); }
    // レースの出来事を音にする。e: { t, who, a, b, p, x }
    event(e, view) {
      const me = e.who === 0, P = (n, g, o = {}) => this.play(n, { g, ...(me ? {} : { p: e.p }), ...o }), R = (s = 0.06) => 1 + (Math.random() - 0.5) * 2 * s;
      switch (e.t) {
        case EV.COUNT: return P("COUNT", 0.6, { p: null });
        case EV.GO: return P("GO", 0.8, { p: null });
        case EV.HOP: return P("HOP", me ? 0.34 : 0.2, { r: R() });
        case EV.LAND: return e.a ? P("SPLASH", clamp(0.25 + e.x * 0.07, 0, 0.9), { r: R() }) : P("LAND", clamp(0.18 + e.x * 0.06, 0, 0.8), { r: R() });
        case EV.TURBO: return P("TURBO" + clamp(e.a, 1, 3), me ? 0.62 : 0.4);
        case EV.PAD: return P("PAD", me ? 0.5 : 0.3), me && P("BOOST", 0.42);
        case EV.COIN: return me && P("COIN", 0.4, { r: 1 + view[29] * 0.012 });
        case EV.BOX: return P("BOX", me ? 0.5 : 0.35, { r: R() });
        case EV.ITEM: return me && P("ITEM", 0.5);
        case EV.USE:
          if (e.a === IT.GEL || e.a === IT.GEL3) return P("BOOST", me ? 0.7 : 0.4);
          if (e.a === IT.HELM) return P("TRICK", me ? 0.6 : 0.5, { r: 0.75 }), P("BOOST", 0.4);
          if (e.a === IT.TRAIN) return P("BELL", 0.4, { r: 1.5 }), P("BOOST", 0.6);
          if (e.a === IT.COINS) return [0, 0.09, 0.18].forEach((d, i) => me && this.play("COIN", { g: 0.4, d, r: 1 + i * 0.12 }));
          if (e.a === IT.COMET) return P("ICE", 0.5, { r: 1.3 }), P("THROW", 0.6, { r: 0.7 });
          return;
        case EV.THROW: return e.a === IT.FIRE ? P("FIRE", 0.55, { r: R() }) : P("THROW", 0.55, { r: e.a === IT.BUBBLE ? 0.7 : e.a === IT.BOTTLE ? 1.15 : 0.95 });
        case EV.HIT: {
          const it = e.x | 0;
          P("HIT", me ? 0.8 : 0.6, { r: R() });
          if (it === IT.BOTTLE) P("SPLASH", 0.7);
          if (it === IT.FIRE) P("BOOM", 0.4, { r: 1.7 });
          return;
        }
        case EV.WALL: return e.a === 2 ? P("BLOCK", 0.3, { p: e.p, r: 1.4 }) : P("WALL", clamp(0.12 + e.x * 0.07, 0, 0.75) * (me ? 1 : 0.7), { r: R() });
        case EV.BUMP: return this.play("BUMP", { g: 0.55, p: me ? null : e.p, r: R() });
        case EV.FLY: return P("THROW", me ? 0.5 : 0.25, { r: 0.62 }), P("HOP", me ? 0.4 : 0.2, { r: 0.8 });
        case EV.TRICK: return e.b ? P("TRICK", me ? 0.42 : 0.22, { r: Math.pow(2, (e.b - 1) / 6) }) : P("THROW", me ? 0.42 : 0.2, { r: e.a === 5 ? 1.5 : 1.15 }); // 回り始め: 風を切る音 / 1回転し終えた: 鈴
        case EV.STICK: return P("BOOST", me ? 0.6 : 0.3), me && P("ITEM", e.a === 2 ? 0.55 : 0.3, { r: e.a === 2 ? 1 : 0.84 });
        case EV.CRASH: return P("CRASH", me ? 0.95 : 0.6, { r: R(0.04) });
        case EV.THUD: return P("WALL", clamp(e.x * 0.05, 0.1, 0.5) * (me ? 1 : 0.6), { r: 0.72 + Math.random() * 0.2 }), e.a && P("SPLASH", clamp(e.x * 0.04, 0.05, 0.4), { r: 1.25 });
        case EV.FALL: return me && P("FALL", 0.5);
        case EV.RESCUE: return me && P("RESCUE", 0.5);
        case EV.LAP: return me && !e.b && P("LAP", 0.6);
        case EV.WARN: return void (this.warnT = 0);
        case EV.BOOM:
          if (e.a === IT.FIRE) return this.play("BOOM", { g: 0.5, p: e.p, r: 1.7 });
          if (e.a === IT.COMET) this.play("ICE", { g: 1, p: e.p });
          if (e.a === IT.BUBBLE) this.play("SPLASH", { g: 1, p: e.p, r: 0.85 });
          return this.play("BOOM", { g: 1, p: e.p, rev: 1 });
        case EV.CHARGE: return me && P("CHARGE" + clamp(e.a, 1, 3), 0.42);
        case EV.BLOCK: return P("BLOCK", 0.55, { p: me ? null : e.p });
        case EV.WIND: return P("GUST", 0.8, { p: null });
        case EV.BELL: return P("BELL", me ? 0.7 : 0.6);
        case EV.STALL: return me && P("STALL", 0.7);
        case EV.SLIP: return me && P("BOOST", 0.5, { r: 1.22 });
        case EV.RANK: return P(e.b < e.a ? "UP" : "DOWN", 0.2, { rev: 0.2 });
        case EV.SPLASH: return P("SPLASH", 0.6, { r: R() });
        case EV.THUNDER: return this.play("THUNDER", { g: 0.25 + 0.5 * e.x, d: 0.5 + (1 - e.x) * 2.2 + Math.random() * 0.6, r: 0.85 + Math.random() * 0.25, rev: 0.3 });
      }
    }
    // 毎コマ。v: VIEW(64個) o: { ped こいでいる, crowd 歓声の量 0〜1, run 走っている, menu はじめの画面 }
    update(v, o, dt) {
      this.eye = [v[0], v[1], v[2]], this.right = [v[4], v[5], v[6]];
      if (!this.ac || !this.loop.rain) return;
      const kmh = v[28], s = kmh / 3.6, k = clamp(s / 34, 0, 1.4), air = v[56] > 0, sky = v[15], run = o.run;
      this.setL("rain", (o.rain ?? 1) * (o.menu ? 0.5 : 0.62) * mix(0.32, 1, sky), 1, 0.25);
      this.setL("crowd", 0.75 * o.crowd * (o.menu ? 0.35 : 1), 1, 0.2);
      if (this.sky !== sky) (this.sky = sky), this.amb.frequency.setTargetAtTime(mix(1500, 16000, sky), this.ac.currentTime, 0.2), this.rev.gain.setTargetAtTime(mix(0.75, 0.2, sky), this.ac.currentTime, 0.2);
      const flood = v[58] === 4 && !air; // SF_FLOOD(track.h)
      this.setL("wind", run ? 0.5 * k * k + (v[57] ? 0.35 : 0) + (v[45] > 0 ? 0.12 : 0) : 0, 0.75 + 0.5 * k, 0.1);
      this.setL("tyre", run && !air ? 0.34 * Math.min(1, k * 1.3) : 0, 0.7 + 0.5 * k);
      this.setL("water", run && flood ? 0.7 * Math.min(1, s / 10) : 0, 0.8 + 0.3 * k);
      this.setL("skid", run && v[42] && !air ? 0.3 * Math.min(1, s / 12) : 0, 0.92 + 0.10 * v[43], 0.04);
      this.setL("wheel", run && !o.ped && s > 1 ? 0.16 : 0, clamp(s / 11, 0.25, 3.2), 0.03);
      this.setL("chain", run && o.ped && s > 0.5 ? 0.14 : 0, clamp(0.6 + k * 0.7, 0.5, 1.6));
      this.setL("star", run && v[39] > 0 ? 0.4 * Math.min(1, v[39] * 1.5) : 0, 1.05), this.setL("train", run && v[40] > 0 ? 0.5 : 0, 1.1);
      // うしろから来るアイテムの知らせ: 近いほど速く鳴る
      if (run && v[47] > 0) { this.warnT -= dt; if (this.warnT <= 0) this.play("WARN", { g: 0.34, rev: 0.1 }), (this.warnT = mix(0.55, 0.20, clamp(v[47], 0, 1))); }
    }
    // 曲。id: "race" "last" "menu" または null(止める)
    music(id, o = {}) {
      if (!this.ac) return void (this.want = [id, o]);
      this.want = null;
      const t = this.ac.currentTime + (o.at || 0) + 0.05;
      if (this.cur) this.cur.fadeOut(this.ac.currentTime + 0.01, o.out ?? 0.35), this.old.push(this.cur), (this.cur = null);
      if (id) (this.cur = BgmEngine.player(this.ac, this.mst, KT.TRACKS[id], { t0: t, fade: o.fade ?? 0.05, from: o.from })), this.cur.heat(id === "last"), this.tick();
      this.id = id;
    }
    tick() {
      if (this.ac.state !== "running") return;
      const t = this.ac.currentTime, until = t + 0.45;
      this.cur?.schedule(until);
      for (const p of this.old) p.schedule(until);
      this.old = this.old.filter((p) => (p.done(t) ? (p.dispose(), false) : true));
    }
    // ひと休み: 全部の音を止める・もどす
    hold(on) { this.held = on; if (this.ac) (on ? this.ac.suspend() : this.ac.resume()).catch(() => {}); }
    volume(o) {
      Object.assign(this.opt, o);
      if (this.ac) this.mus.gain.setTargetAtTime(this.opt.music, this.ac.currentTime, 0.03), this.sfx.gain.setTargetAtTime(this.opt.sfx, this.ac.currentTime, 0.03);
    }
  }
  for (const k of ["unlock", "loops", "play", "ui", "event", "update", "music", "tick", "hold", "volume"]) {
    const f = Audio.prototype[k];
    Audio.prototype[k] = function (...a) { try { return f.apply(this, a); } catch (e) { this.fail(e); } };
  }
  const build = Audio.prototype.build;
  Audio.prototype.build = function (...a) { return build.apply(this, a).catch((e) => this.fail(e)); };
  KT.Audio = Audio;
})();
