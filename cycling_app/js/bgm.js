// シティデュエルのBGM。その場で音を作って鳴らす、オリジナルの曲(音のファイルは使わない)。
// 曲は TRACKS にデータとして書く(テンポ・調・区間ごとのコード進行・ベース・ドラム・メロディ・パッド・音色)。
// 曲を足すときは TRACKS に1つ足すだけでよい。BgmEngine は AudioContext でも OfflineAudioContext でも同じに動く。

const BgmEngine = (() => {
  // ---------- 音の名前 ----------
  const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  // "E5" → 76(MIDIの番号)。"F#4" "Bb3" も書ける
  const midi = (s) => {
    const m = /^([A-G])([#b]?)(-?\d)$/.exec(s);
    if (!m) throw new Error("bad note " + s);
    return PC[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0) + 12 * (+m[3] + 1);
  };
  const QUAL = { "": [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11], m9: [0, 3, 7, 10, 14], 9: [0, 4, 7, 10, 14], sus2: [0, 2, 7], sus4: [0, 5, 7], add9: [0, 4, 7, 14], 5: [0, 7, 12] };
  // "Em" "Cmaj7" "B7" "C5"(パワーコード)
  const chord = (s) => {
    const m = /^([A-G])([#b]?)(.*)$/.exec(s);
    if (!m || !QUAL[m[3]]) throw new Error("bad chord " + s);
    return { pc: (PC[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0) + 12) % 12, iv: QUAL[m[3]] };
  };
  // base 以上 base+12 未満のところに根音を置く
  const rootNear = (pc, base) => base + ((pc - (base % 12) + 12) % 12);
  const hz = (m) => 440 * 2 ** ((m - 69) / 12);

  // ---------- 曲のデータを、鳴らしやすい形にする ----------
  const LANES = ["k", "s", "c", "h", "r", "p"];
  const VEL = { x: 1, X: 1.25, g: 0.38, o: 1 }; // o はオープンハイハット
  const drumPat = (d) => {
    const out = {};
    for (const l of LANES) out[l] = d && d[l] ? [...d[l]].map((ch) => (ch === "." ? 0 : ch === "o" ? -1 : VEL[ch] || 1)) : null;
    return out;
  };
  // メロディ: 1つの記号が res 個の16分音符。"-" は前の音をのばす、"." は休み
  const melody = (def) => {
    const res = def.res || 2, toks = def.bars.join(" ").trim().split(/\s+/);
    const ev = new Array(toks.length * res).fill(null);
    for (let i = 0; i < toks.length; i++) {
      const tk = toks[i];
      if (tk === "-" || tk === ".") continue;
      let n = 1;
      while (toks[i + n] === "-") n++;
      ev[i * res] = { m: midi(tk), len: n * res };
    }
    return ev;
  };
  // ベース: 16文字。x 根音 / o 1オクターブ上 / 5 五度 / 3 三度 / 7 七度 / - のばす / . 休み
  const bassPat = (s) => {
    const ev = new Array(16).fill(null);
    for (let i = 0; i < 16; i++) {
      if (s[i] === "-" || s[i] === ".") continue;
      let n = 1;
      while (s[i + n] === "-") n++;
      ev[i] = { c: s[i], len: n };
    }
    return ev;
  };
  const compile = (tr) => {
    const D = {};
    for (const k in tr.drums) D[k] = drumPat(tr.drums[k]);
    const hot = drumPat(tr.hot || {});
    const BP = {};
    for (const k in tr.bass) BP[k] = bassPat(tr.bass[k]);
    const MEL = {};
    for (const k in tr.melodies) MEL[k] = melody(tr.melodies[k]);
    const bars = [];
    let loopBar = 0;
    tr.form.forEach((name, fi) => {
      const s = tr.sections[name];
      if (fi === (tr.loopFrom || 0)) loopBar = bars.length;
      for (let k = 0; k < s.bars; k++) bars.push({ s, k, chords: s.chords[k % s.chords.length].split("|").map(chord), first: k === 0, last: k === s.bars - 1 });
    });
    return { tr, D, hot, BP, MEL, bars, loopBar };
  };
  const cache = new Map();
  const compiled = (tr) => cache.get(tr) || (cache.set(tr, compile(tr)), cache.get(tr));

  // ---------- AudioContext ごとに1回だけ作るもの(雑音・残響の応答) ----------
  const perCtx = new WeakMap();
  const shared = (ac) => {
    let o = perCtx.get(ac);
    if (o) return o;
    const sr = ac.sampleRate, noise = ac.createBuffer(1, sr, sr), nd = noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    // 残響: 2.6秒の、だんだん小さく暗くなる雑音(左右で別の雑音)
    const len = Math.floor(sr * 2.6), ir = ac.createBuffer(2, len, sr);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const x = i / len, a = 0.2 + 0.75 * x; // あとほど高い音が減る
        lp += (1 - a) * ((Math.random() * 2 - 1) - lp);
        d[i] = lp * Math.pow(1 - x, 2.4) * (i < sr * 0.012 ? i / (sr * 0.012) : 1);
      }
    }
    o = { noise, ir };
    perCtx.set(ac, o);
    return o;
  };

  // 全体の出口: 曲 → 圧縮(音割れ防止) → 音量 0.16 → スピーカー。残響は全部の曲で1つを共有する
  const master = (ac, dest, level) => {
    const inp = ac.createGain(), comp = ac.createDynamicsCompressor(), out = ac.createGain(), rev = ac.createConvolver(), revIn = ac.createGain(), revHP = ac.createBiquadFilter();
    comp.threshold.value = -10;
    comp.knee.value = 8;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;
    out.gain.value = level == null ? 0.16 : level;
    rev.buffer = shared(ac).ir;
    revHP.type = "highpass";
    revHP.frequency.value = 220; // 低い音の残響はにごるので切る
    inp.connect(comp).connect(out).connect(dest);
    revIn.connect(revHP).connect(rev).connect(comp);
    return { inp, revIn, out, comp };
  };

  // ---------- 1曲を鳴らす係 ----------
  // ac: AudioContext / OfflineAudioContext, mst: master() の戻り値, tr: TRACKS の1つ
  // o.t0: 鳴らし始める時刻, o.fade: 入りのフェード秒, o.from: 始める区間の名前(試聴・テスト用)
  const player = (ac, mst, tr, o = {}) => {
    const C = compiled(tr), I = tr.inst, X = tr.mix;
    const { noise } = shared(ac);
    const S16 = 60 / tr.bpm / 4;
    const gainN = (v) => {
      const g = ac.createGain();
      g.gain.value = v;
      return g;
    };
    const filt = (type, f, q) => {
      const n = ac.createBiquadFilter();
      n.type = type;
      n.frequency.value = f;
      if (q != null) n.Q.value = q;
      return n;
    };
    // この曲の出口(曲の切りかえで、これをフェードする)
    const dry = gainN(0), wet = gainN(0), vol = tr.vol || 1;
    dry.connect(mst.inp);
    wet.connect(mst.revIn);
    const t0 = o.t0 == null ? ac.currentTime + 0.05 : o.t0, fade = o.fade || 0.02;
    dry.gain.setValueAtTime(0, t0);
    dry.gain.linearRampToValueAtTime(vol, t0 + fade);
    wet.gain.setValueAtTime(0, t0);
    wet.gain.linearRampToValueAtTime(vol, t0 + fade);
    // 楽器ごとのまとめ
    const drums = gainN(X.drums), bassB = gainN(X.bass), leadB = gainN(X.lead);
    drums.connect(dry);
    bassB.connect(dry);
    leadB.connect(dry);
    // パッドとアルペジオは同じフィルターを通す(イントロで開く・終盤で明るく)
    const tone = filt("lowpass", 800, 0.7);
    tone.connect(dry);
    const padDuck = gainN(1), padB = gainN(X.pad), pluckB = gainN(X.pluck);
    padB.connect(padDuck).connect(tone);
    pluckB.connect(tone);
    // アルペジオは左右に振る(音ごとにパンを作らず、左右の入口を2つだけ用意する)
    const panTo = (v) => {
      const g = gainN(1);
      if (ac.createStereoPanner) {
        const pn = ac.createStereoPanner();
        pn.pan.value = v;
        g.connect(pn).connect(pluckB);
      } else g.connect(pluckB);
      return g;
    };
    const pluckL = panTo(-0.3), pluckR = panTo(0.3);
    // 残響へ送る量
    const sendRev = (node, amt) => {
      const g = gainN(amt);
      node.connect(g).connect(wet);
    };
    sendRev(padDuck, X.padRev == null ? 0.5 : X.padRev);
    sendRev(pluckB, 0.25);
    sendRev(leadB, X.leadRev == null ? 0.35 : X.leadRev);
    const snareRev = gainN(0.3);
    snareRev.connect(wet);
    // テンポに合わせたディレイ(付点8分)。こだまは少しずつ暗くなる
    const dly = ac.createDelay(1.5), dlyLP = filt("lowpass", 2600, 0.5), dlyFB = gainN(tr.fx && tr.fx.fb != null ? tr.fx.fb : 0.33), dlyOut = gainN(tr.fx && tr.fx.dly != null ? tr.fx.dly : 0.28);
    dly.delayTime.value = Math.min(1.4, S16 * 3);
    dly.connect(dlyLP).connect(dlyFB).connect(dly);
    dlyLP.connect(dlyOut).connect(dry);
    dlyOut.connect(wet);
    const dlySend = (node, amt) => {
      const g = gainN(amt);
      node.connect(g).connect(dly);
    };
    dlySend(leadB, 0.45);
    dlySend(pluckB, 0.35);

    // ---- 音を1つずつ作る(鳴らしたら消える) ----
    const env = (g, t, a, peak, hold, rel) => {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peak, t + a);
      if (hold > a) g.gain.setValueAtTime(peak, t + hold);
      g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(hold, a) + rel);
    };
    const noiseSrc = (t, dur) => {
      const s = ac.createBufferSource();
      s.buffer = noise;
      s.start(t, Math.random() * 0.4, dur + 0.05);
      return s;
    };
    const kick = (t, v) => {
      const os = ac.createOscillator(), g = gainN(0), k = I.kick || {};
      os.frequency.setValueAtTime(k.hi || 165, t);
      os.frequency.exponentialRampToValueAtTime(k.lo || 46, t + (k.sweep || 0.09));
      env(g, t, 0.002, v, 0.02, k.dec || 0.26);
      os.connect(g).connect(drums);
      os.start(t);
      os.stop(t + 0.4);
      // キックの音の頭(カチッ)
      const c = noiseSrc(t, 0.012), cg = gainN(0), cf = filt("bandpass", 3200, 0.8);
      env(cg, t, 0.001, v * 0.25, 0.002, 0.012);
      c.connect(cf).connect(cg).connect(drums);
      // キックに合わせてパッドを少し下げる(サイドチェイン風)
      const d = padDuck.gain, deep = X.duck == null ? 0.35 : X.duck;
      d.setValueAtTime(1, t);
      d.linearRampToValueAtTime(deep, t + 0.012);
      d.setTargetAtTime(1, t + 0.03, 60 / tr.bpm / 5);
    };
    const snare = (t, v) => {
      const n = noiseSrc(t, 0.2), f = filt("highpass", 1500, 0.7), g = gainN(0);
      env(g, t, 0.001, v * 0.5, 0.005, 0.14);
      n.connect(f).connect(g);
      g.connect(drums);
      g.connect(snareRev);
      const os = ac.createOscillator(), og = gainN(0);
      os.type = "triangle";
      os.frequency.setValueAtTime(200, t);
      os.frequency.exponentialRampToValueAtTime(150, t + 0.06);
      env(og, t, 0.001, v * 0.45, 0.004, 0.07);
      os.connect(og).connect(drums);
      os.start(t);
      os.stop(t + 0.12);
    };
    const clap = (t, v) => {
      const n = noiseSrc(t, 0.25), f = filt("bandpass", 1300, 1.2), g = gainN(0);
      g.gain.setValueAtTime(0.0001, t);
      for (let j = 0; j < 3; j++) {
        g.gain.setValueAtTime(v * 0.6, t + j * 0.011);
        g.gain.exponentialRampToValueAtTime(v * 0.12, t + j * 0.011 + 0.009);
      }
      g.gain.setValueAtTime(v * 0.5, t + 0.034);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      n.connect(f).connect(g);
      g.connect(drums);
      g.connect(snareRev);
    };
    const hat = (t, v, open) => {
      const len = open ? 0.24 : 0.035, n = noiseSrc(t, len), f = filt("highpass", 7600, 0.6), g = gainN(0);
      env(g, t, 0.001, v * (open ? 0.17 : 0.2), 0.002, len);
      n.connect(f).connect(g).connect(drums);
    };
    const ride = (t, v) => {
      const n = noiseSrc(t, 0.35), f = filt("bandpass", 8800, 1.4), g = gainN(0);
      env(g, t, 0.001, v * 0.22, 0.004, 0.32);
      n.connect(f).connect(g).connect(drums);
    };
    const shaker = (t, v) => {
      const n = noiseSrc(t, 0.07), f = filt("bandpass", 5200, 1.8), g = gainN(0);
      env(g, t, 0.012, v * 0.22, 0.015, 0.05);
      n.connect(f).connect(g).connect(drums);
    };
    const crash = (t, v) => {
      const n = noiseSrc(t, 1.8), f = filt("highpass", 4200, 0.5), g = gainN(0);
      env(g, t, 0.002, v * 0.2, 0.01, 1.7);
      n.connect(f).connect(g);
      g.connect(drums);
      g.connect(snareRev);
    };
    // 区間の終わりに向けて、風が吹き上がるような雑音
    const riser = (t, dur) => {
      const n = noiseSrc(t, dur), f = filt("bandpass", 500, 1.5), g = gainN(0);
      f.frequency.setValueAtTime(500, t);
      f.frequency.exponentialRampToValueAtTime(7000, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + dur * 0.95);
      g.gain.linearRampToValueAtTime(0, t + dur);
      n.connect(f).connect(g);
      g.connect(drums);
      g.connect(snareRev);
    };
    const DRUM = { k: kick, s: snare, c: clap, r: ride, p: shaker };

    // ベース: のこぎり波(など)に、音ごとに閉じていくフィルター。必要なら1オクターブ下のサイン波
    const bass = (t, m, dur, v) => {
      const b = I.bass, f = filt("lowpass", b.cut, b.q || 3), g = gainN(0);
      f.frequency.setValueAtTime(b.cut + (b.env || 900), t);
      f.frequency.exponentialRampToValueAtTime(b.cut, t + Math.min(dur, 0.12));
      env(g, t, 0.004, v, dur * 0.85, 0.05);
      f.connect(g).connect(bassB);
      const oscs = [];
      for (const dt of b.detune ? [-b.detune, b.detune] : [0]) {
        const os = ac.createOscillator();
        os.type = b.type || "sawtooth";
        os.frequency.value = hz(m);
        os.detune.value = dt;
        os.connect(f);
        oscs.push(os);
      }
      if (b.sub) {
        const os = ac.createOscillator(), sg = gainN(b.sub);
        os.frequency.value = hz(m - 12);
        os.connect(sg).connect(g);
        oscs.push(os);
      }
      for (const os of oscs) os.start(t), os.stop(t + dur + 0.08);
    };
    // アルペジオ・刻み(はじくような音)
    const pluck = (t, m, v, pan) => {
      const p = I.pluck, f = filt("lowpass", p.cut, p.q || 2), g = gainN(0), os = ac.createOscillator();
      os.type = p.type || "square";
      os.frequency.value = hz(m);
      f.frequency.setValueAtTime(p.cut * 2.2, t);
      f.frequency.exponentialRampToValueAtTime(p.cut * 0.35, t + (p.dec || 0.18));
      env(g, t, 0.003, v, 0.01, p.dec || 0.18);
      os.connect(f).connect(g).connect(pan < 0 ? pluckL : pan > 0 ? pluckR : pluckB);
      os.start(t);
      os.stop(t + (p.dec || 0.18) + 0.06);
    };
    // 主旋律: 少しずらした2つの音 + 遅れてかかるビブラート
    const lead = (t, m, dur, v) => {
      const L = I.lead, f = filt("lowpass", L.cut, L.q || 1), g = gainN(0);
      env(g, t, L.atk || 0.012, v, Math.max(0.03, dur - 0.03), L.rel || 0.12);
      f.connect(g).connect(leadB);
      const lfo = ac.createOscillator(), lg = gainN(0);
      lfo.frequency.value = 5.4;
      lg.gain.setValueAtTime(0, t);
      if (dur > 0.25) lg.gain.linearRampToValueAtTime(L.vib || 14, t + Math.min(dur, 0.5));
      lfo.connect(lg);
      const oscs = [lfo];
      const types = L.types || [L.type || "sawtooth", L.type || "sawtooth"];
      types.forEach((ty, j) => {
        const os = ac.createOscillator();
        os.type = ty;
        os.frequency.value = hz(m + (L.octs ? L.octs[j] || 0 : 0));
        os.detune.value = (j ? 1 : -1) * (L.detune || 6);
        lg.connect(os.detune);
        os.connect(f);
        oscs.push(os);
      });
      for (const os of oscs) os.start(t), os.stop(t + dur + (L.rel || 0.12) + 0.1);
    };
    // パッド(空と風): 1音に2つのずらしたのこぎり波、ゆっくり立ち上がる
    const pad = (t, notes, dur, v) => {
      const P = I.pad, f = filt("lowpass", P.cut, 0.6), g = gainN(0);
      const atk = P.atk || 0.35;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(v, t + Math.min(atk, dur * 0.6));
      g.gain.setValueAtTime(v, t + dur);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur + (P.rel || 0.45));
      f.connect(g).connect(padB);
      for (const m of notes)
        for (const dt of [-P.detune || -9, P.detune || 9]) {
          const os = ac.createOscillator();
          os.type = P.type || "sawtooth";
          os.frequency.value = hz(m);
          os.detune.value = dt;
          os.connect(f);
          os.start(t);
          os.stop(t + dur + (P.rel || 0.45) + 0.05);
        }
    };

    // ---- 進め方 ----
    let st = 0, nextT = t0, hot = false, stopAt = Infinity;
    if (o.from) {
      const bi = C.bars.findIndex((b) => b.s === tr.sections[o.from] && b.first);
      if (bi > 0) st = bi * 16;
    }
    const barAt = (n) => (n < C.bars.length ? C.bars[n] : C.bars[C.loopBar + ((n - C.loopBar) % (C.bars.length - C.loopBar))]);
    const BAR = S16 * 16, CUT = (tr.fx && tr.fx.cut) || 2600;
    let curCut = CUT;
    const step = (t, n) => {
      const B = barAt(Math.floor(n / 16)), S = B.s, i = n % 16, si = B.k * 16 + i;
      const ch = B.chords[B.chords.length > 1 && i >= 8 ? 1 : 0];
      const tt = t + (i % 2 ? (tr.swing || 0) * S16 : 0); // 跳ねるリズム
      const hum = () => 0.92 + Math.random() * 0.12;
      if (i === 0) {
        // パッドとアルペジオのフィルター: イントロは閉じた所から開く、終盤は明るく
        const sw = S.sweep, f = (S.cut || 1) * (hot ? 1.9 : 1);
        const target = CUT * (sw ? sw[0] + (sw[1] - sw[0]) * ((B.k + 1) / S.bars) : f);
        if (B.first && sw) curCut = CUT * sw[0];
        tone.frequency.setValueAtTime(curCut, t);
        curCut = Math.min(16000, target);
        tone.frequency.linearRampToValueAtTime(curCut, t + (sw ? BAR : 0.4));
        if (B.first && S.crash) crash(t, 1);
        if (B.last && S.riser) riser(t, BAR);
        if (S.pad !== false) {
          const half = B.chords.length > 1;
          B.chords.forEach((c, j) => {
            const r = rootNear(c.pc, I.pad.base);
            pad(t + j * BAR * 0.5, c.iv.slice(0, 4).map((x) => r + x), half ? BAR * 0.5 : BAR, I.pad.v * (S.padV || 1));
          });
        }
      }
      // ドラム
      const pat = B.last && S.fill ? C.D[S.fill] : C.D[S.drums];
      if (pat) {
        for (const l of LANES) {
          let v = pat[l] ? pat[l][i] : 0;
          const hv = hot && S.drums !== "none" && S.hot !== false && C.hot[l] ? C.hot[l][i] : 0;
          if (hv && (!v || (v > 0 && hv > v))) v = hv;
          if (!v) continue;
          if (l === "h") hat(tt, (v < 0 ? 1 : v) * hum(), v < 0);
          else DRUM[l](tt, v * hum());
        }
      }
      // ベース
      const bp = S.bass && C.BP[S.bass];
      const be = bp && bp[i];
      if (be) {
        const r = rootNear(ch.pc, I.bass.base);
        const iv = { x: 0, o: 12, 5: 7, 3: ch.iv[1], 7: ch.iv[3] || 10 }[be.c] || 0;
        bass(tt, r + iv, be.len * S16 * (be.len > 1 ? 1 : 0.8), I.bass.v * hum());
      }
      // アルペジオ / 刻み
      const ap = S.arp && tr.arps[S.arp];
      const a = ap && ap[i];
      if (a != null) {
        const r = rootNear(ch.pc, I.pluck.base), ivs = ch.iv.filter((x) => x < 12);
        if (a === "c") ivs.forEach((x, j) => pluck(tt, r + x, I.pluck.v * 0.6 * hum(), j - 1));
        else pluck(tt, r + ivs[a % ivs.length] + 12 * Math.floor(a / ivs.length), I.pluck.v * hum(), i % 4 === 2 ? 1 : i % 4 === 0 ? -1 : 0);
      }
      // 主旋律(終盤は1オクターブ上も重ねる)
      const mel = S.lead && C.MEL[S.lead];
      if (mel) {
        const e = mel[si % mel.length];
        if (e) {
          const d = e.len * S16 * 0.94;
          lead(tt, e.m, d, I.lead.v);
          if (hot) lead(tt, e.m + 12, d, I.lead.v * 0.45);
        }
      }
    };
    return {
      track: tr,
      // until(秒)までの音を、先に予約しておく
      schedule(until) {
        while (nextT < until && nextT < stopAt) {
          step(nextT, st);
          st++;
          nextT += S16;
        }
      },
      heat(v) {
        hot = !!v;
      },
      // t から dur 秒で消して、そのあとは予約しない
      fadeOut(t, dur) {
        for (const g of [dry, wet]) {
          g.gain.cancelScheduledValues(t);
          g.gain.setValueAtTime(g.gain.value, t);
          g.gain.linearRampToValueAtTime(0, t + dur);
        }
        stopAt = t + dur;
      },
      done: (t) => t > stopAt + 3,
      dispose() {
        try {
          dry.disconnect();
          wet.disconnect();
        } catch (e) {}
      },
    };
  };

  // ======================================================================
  // 曲(すべてオリジナル)
  // ======================================================================
  const TRACKS = [
    // 1. 追い風の稜線: いまの曲(Em-C-D-Bm)を、ロードバイクで走る感じに。転がる16分のベース、4つ打ち、空と風のパッド
    {
      id: "tailwind",
      name: "追い風の稜線(Tailwind Ridge)",
      bpm: 148,
      vol: 0.47,
      mix: { drums: 0.95, bass: 1, lead: 1, pad: 1, pluck: 1, duck: 0.35 },
      fx: { cut: 2600, fb: 0.3, dly: 0.26 },
      inst: {
        bass: { type: "sawtooth", base: 35, cut: 620, env: 1400, q: 4, v: 0.3 },
        pluck: { type: "square", base: 64, cut: 2200, dec: 0.16, v: 0.085 },
        lead: { type: "sawtooth", cut: 3400, detune: 7, v: 0.12, vib: 16 },
        pad: { type: "sawtooth", base: 52, cut: 1500, v: 0.045, detune: 11 },
      },
      drums: {
        intro: { k: "x...x...x...x...", p: "g.g.g.g.g.g.g.g." },
        main: { k: "x...x...x...x...", s: "....x.......x...", h: "x.o.x.o.x.o.x.o." },
        build: { k: "x...x...x...x...", s: "....x.......x..g", h: "xgxgxgxgxgxgxgxg" },
        drive: { k: "x...x...x...x...", s: "....x.......x...", c: "....x.......x...", h: "x.o.x.oxx.o.x.ox", p: "..g...g...g...g." },
        fill: { k: "x...x...x...x...", s: "....x...x.x.xxxx", h: "x.x.x.x........." },
        roll: { k: "x...x...x...x...", s: "x.x.x.x.xxxxXXXX", h: "x.x.x.x.x.x.x.x." },
        brk: { h: "..g...g...g...g.", p: "g.g.g.g.g.g.g.g." },
      },
      hot: { k: "x...x...x...x.x.", s: "......g.......g.", h: "xxoxxxoxxxoxxxox", r: "x...............", p: "gggggggggggggggg" },
      bass: {
        pulse: "x.x.x.x.x.x.x.x.",
        roll: "xxoxxxoxxxoxxxox",
        drive: "xxoxxxoxxxoxx5ox",
        long: "x-------x-----5-",
      },
      arps: {
        up: [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 3, 4, 3, 2, 1],
        slow: [0, null, 2, null, 3, null, 2, null, 1, null, 3, null, 4, null, 2, null],
      },
      melodies: {
        verse: { bars: ["E5 . E5 G5 - . F#5 E5", "D5 . E5 - - . . .", "F#5 . F#5 A5 - . G5 F#5", "D5 - B4 - - . . .", "E5 . E5 G5 - . B5 A5", "G5 . E5 - - . G5 A5", "A5 - F#5 - D5 - E5 F#5", "F#5 - - - - . . ."] },
        pre: { bars: ["E5 - G5 - C6 - B5 -", "A5 - F#5 - D5 - . .", "G5 - - - B5 - - -", "E5 - - - - - . .", "E5 - G5 - C6 - D6 -", "C6 - B5 - A5 - F#5 -", "D#5 - F#5 - A5 - B5 -", "D#6 - - - - - . ."] },
        chorus: { bars: ["D5 - G5 - A5 - B5 -", "A5 - - F#5 D5 - E5 F#5", "G5 - - - E5 - B4 -", "C5 - E5 - G5 - F#5 E5", "D5 - G5 - A5 - B5 -", "D6 - - B5 A5 - F#5 A5", "G5 - - E5 G5 - A5 B5", "A5 - - - - - . ."] },
      },
      sections: {
        intro: { bars: 4, chords: ["Em", "C", "D", "Bm"], drums: "intro", bass: "pulse", arp: "up", sweep: [0.15, 1], riser: true, hot: false },
        A: { bars: 8, chords: ["Em", "C", "D", "Bm"], drums: "main", bass: "roll", arp: "up", lead: "verse", crash: true, fill: "fill", padV: 0.7 },
        B: { bars: 8, chords: ["C", "D", "Em", "Em", "C", "D", "B7", "B7"], drums: "build", bass: "pulse", arp: "slow", lead: "pre", fill: "roll", riser: true },
        C: { bars: 8, chords: ["G", "D", "Em", "C", "G", "D", "C", "D"], drums: "drive", bass: "drive", arp: "up", lead: "chorus", crash: true, fill: "fill", cut: 1.35, padV: 1.15 },
        brk: { bars: 4, chords: ["Cmaj7", "D", "Em", "Em"], drums: "brk", bass: "long", arp: "slow", cut: 0.7, riser: true, padV: 1.3 },
      },
      form: ["intro", "A", "B", "C", "brk", "A", "B", "C", "C"],
      loopFrom: 1,
    },

    // 2. スプリント・ライン: 速い曲。Aメロはドラムンベース、サビはユーロビート風の4つ打ちとオクターブのベース
    {
      id: "sprint",
      name: "スプリント・ライン(Sprint Line)",
      bpm: 174,
      vol: 0.41,
      mix: { drums: 0.95, bass: 1, lead: 1, pad: 1, pluck: 1, duck: 0.3 },
      fx: { cut: 3000, fb: 0.28, dly: 0.22 },
      inst: {
        kick: { hi: 180, lo: 50, dec: 0.2 },
        bass: { type: "sawtooth", base: 33, cut: 520, env: 1100, q: 5, v: 0.26, detune: 12, sub: 0.6 },
        pluck: { type: "square", base: 69, cut: 2600, dec: 0.12, v: 0.07 },
        lead: { types: ["sawtooth", "square"], cut: 4200, detune: 9, v: 0.11, vib: 18, rel: 0.08 },
        pad: { type: "sawtooth", base: 55, cut: 1800, v: 0.04, detune: 13, atk: 0.2 },
      },
      drums: {
        intro: { k: "x.........x.....", h: "x.x.x.x.x.x.x.x." },
        dnb: { k: "x.........x.....", s: "....x.......x...", h: "x.xgx.x.x.xgx.xx", p: "..g...g...g..g.." },
        dnb2: { k: "x.........x..x..", s: "....x..g....x..g", h: "x.xgx.x.x.xgx.xx", r: "x.......x......." },
        euro: { k: "x...x...x...x...", s: "....x.......x...", c: "....x.......x...", h: "..o...o...o...o." },
        fill: { k: "x.........x.....", s: "....x..x.xx.xxxx", h: "x.x.x.x.x.x....." },
        brk: { h: "x.x.x.x.x.x.x.x.", r: "x..............." },
      },
      hot: { k: "x...x...x...x...", s: "...g.......g....", h: "xgxgxgxgxgxgxgxg", r: "x.......x.......", p: "gggggggggggggggg" },
      bass: {
        reese: "x-------x-x-----",
        roll: "x-----x-x-----5-",
        oct: "x.o.x.o.x.o.x.o.",
        long: "x---------------",
      },
      arps: {
        run: [0, 1, 2, 3, 4, 3, 2, 1, 0, 1, 2, 3, 4, 5, 4, 3],
        off: [null, null, 0, null, null, null, 2, null, null, null, 1, null, null, null, 3, null],
      },
      melodies: {
        verse: { bars: ["A4 . C5 E5 - . D5 C5", "A4 . C5 F5 - . E5 C5", "B4 . D5 G5 - . F5 D5", "E5 - - - B4 - - .", "A4 . C5 E5 - . A5 G5", "F5 - E5 - C5 - A4 -", "B4 . D5 G5 - . A5 B5", "G5 - - - - - . ."] },
        pre: { bars: ["C5 - F5 - A5 - G5 F5", "D5 - G5 - B5 - A5 G5", "E5 - G5 - B5 - - -", "A5 - - - C6 - - -", "D6 - C6 - A5 - F5 -", "E5 - G5 - B5 - - -", "C6 - A5 - F5 - C5 -", "B4 - D5 - G#5 - B5 -"] },
        chorus: {
          res: 1,
          bars: [
            "A5 . C6 . E6 - D6 C6 . B5 C6 - A5 - . .",
            "F5 . A5 . C6 - B5 A5 . G5 A5 - F5 - . .",
            "G5 . B5 . D6 - C6 B5 . A5 B5 - G5 - D6 -",
            "E6 - - - D6 - B5 - G5 - E5 - G5 - B5 -",
            "A5 . C6 . E6 - D6 C6 . B5 C6 - E6 - A6 -",
            "A6 - G6 F6 - E6 F6 - C6 - - - A5 - C6 -",
            "B5 - D6 - G6 - F6 - D6 - B5 - G5 - B5 -",
            "G#5 - B5 - D6 - E6 - - - - - . . . .",
          ],
        },
      },
      sections: {
        intro: { bars: 4, chords: ["Am", "F", "G", "Em"], drums: "intro", bass: "long", arp: "run", sweep: [0.12, 0.9], riser: true, hot: false },
        A: { bars: 8, chords: ["Am", "F", "G", "Em", "Am", "F", "G", "G"], drums: "dnb", bass: "reese", arp: "off", lead: "verse", crash: true, fill: "fill", padV: 0.8 },
        B: { bars: 8, chords: ["F", "G", "Em", "Am", "Dm", "Em", "F", "E7"], drums: "dnb2", bass: "roll", arp: "run", lead: "pre", fill: "fill", riser: true, cut: 1.1 },
        C: { bars: 8, chords: ["Am", "F", "G", "Em", "Am", "F", "G", "E7"], drums: "euro", bass: "oct", arp: "run", lead: "chorus", crash: true, fill: "fill", cut: 1.4, padV: 1.1 },
        brk: { bars: 4, chords: ["F", "G", "Am", "Am"], drums: "brk", bass: "long", arp: "off", cut: 0.6, riser: true, padV: 1.3 },
      },
      form: ["intro", "A", "B", "C", "brk", "A", "C", "C"],
      loopFrom: 1,
    },

    // 3. 夜風クルーズ: ゆったり跳ねる、夜の街を流す曲。ベースはシンコペーション、エレピ風の刻み
    {
      id: "night",
      name: "夜風クルーズ(Night Cruise)",
      bpm: 122,
      swing: 0.14,
      vol: 0.36,
      mix: { drums: 0.9, bass: 1.05, lead: 1, pad: 1, pluck: 1, duck: 0.55, leadRev: 0.45 },
      fx: { cut: 2000, fb: 0.4, dly: 0.32 },
      inst: {
        kick: { hi: 140, lo: 44, dec: 0.3, sweep: 0.11 },
        bass: { type: "square", base: 33, cut: 420, env: 700, q: 2, v: 0.27, sub: 0.7 },
        pluck: { type: "triangle", base: 60, cut: 2400, dec: 0.38, v: 0.09 },
        lead: { types: ["triangle", "sine"], octs: [0, 12], cut: 2600, detune: 4, v: 0.15, vib: 12, atk: 0.03, rel: 0.25 },
        pad: { type: "sawtooth", base: 53, cut: 1000, v: 0.045, detune: 8, atk: 0.6, rel: 0.8 },
      },
      drums: {
        intro: { k: "x.......x.......", h: "..g...g...g...g." },
        groove: { k: "x......x..x.....", s: "....x.......x...", h: "x.xgx.xgx.xgx.xx", p: "g.g.g.g.g.g.g.g." },
        groove2: { k: "x......x..x..x..", s: "....x..g....x...", c: "....x.......x...", h: "x.xgx.xgx.xgx.ox" },
        fill: { k: "x......x..x.....", s: "....x.......x.gx", h: "x.xgx.xgx.xg...." },
        brk: { k: "x...............", h: "..g...g...g...g.", r: "x...x...x...x..." },
      },
      hot: { k: "x......x..x...x.", h: "xgxgxgxgxgxgxgxg", r: "x...x...x...x..." },
      bass: {
        walk: "x..x..o.x.5..x..",
        funk: "x.ox..x.x..5x.o.",
        long: "x-----5---x-----",
      },
      arps: {
        stab: [null, null, "c", null, null, null, null, "c", null, null, "c", null, null, null, null, null],
        stab2: [null, null, "c", null, null, null, "c", null, null, null, "c", null, null, "c", null, null],
        soft: [0, null, null, 1, null, null, 2, null, 3, null, null, 2, null, null, 1, null],
      },
      melodies: {
        A: { bars: ["E5 - - G5 - A5 - .", "G5 - - E5 - D5 - .", "F5 - E5 - D5 - C5 -", "E5 - - - - - . .", "E5 - - G5 - A5 - C6", "B5 - - G5 - E5 - .", "F5 - A5 - G5 - E5 -", "D5 - - - - - . ."] },
        B: { bars: ["D5 - F5 - A5 - - .", "G5 - E5 - C5 - - .", "F5 - E5 - D5 - E5 F5", "G5 - - - F5 - D5 -", "D5 - F5 - A5 - C6 -", "B5 - A5 - G5 - E5 -", "F5 - A5 - C6 - E6 -", "D6 - - - B5 - G5 -"] },
        C: { bars: ["A5 - - G5 - E5 - C6", "B5 - - - D5 - G5 -", "G5 - - E5 - B5 - G5", "A5 - - - - . E5 G5", "A5 - - C6 - A5 - F5", "G5 - - B5 - D6 - F6", "E6 - - - - - D6 -", "C6 - - - - - . ."] },
      },
      sections: {
        intro: { bars: 4, chords: ["Fmaj7", "Em7", "Dm7", "Cmaj7"], drums: "intro", bass: "long", arp: "soft", sweep: [0.25, 1], hot: false },
        A: { bars: 8, chords: ["Fmaj7", "Em7", "Dm7", "Cmaj7"], drums: "groove", bass: "walk", arp: "stab", lead: "A", fill: "fill" },
        B: { bars: 8, chords: ["Bbmaj7", "Am7", "Dm9", "G7"], drums: "groove2", bass: "funk", arp: "stab2", lead: "B", fill: "fill", cut: 1.15 },
        C: { bars: 8, chords: ["Fmaj7", "G", "Em7", "Am7", "Dm7", "G7", "Cmaj7", "Cmaj7"], drums: "groove2", bass: "funk", arp: "stab2", lead: "C", crash: true, fill: "fill", cut: 1.3, padV: 1.1 },
        brk: { bars: 4, chords: ["Fmaj7", "Em7", "Dm7", "G7"], drums: "brk", bass: "long", arp: "soft", cut: 0.8, padV: 1.3 },
      },
      form: ["intro", "A", "B", "C", "brk", "A", "B", "C"],
      loopFrom: 1,
    },

    // 4. 峠の壁: 登り坂の曲。重いロックのドラム、パワーコード、Cマイナー
    {
      id: "hill",
      name: "峠の壁(Hill Climb)",
      bpm: 132,
      vol: 0.37,
      mix: { drums: 1, bass: 1, lead: 1, pad: 1, pluck: 1, duck: 0.5, padRev: 0.3 },
      fx: { cut: 2400, fb: 0.25, dly: 0.2 },
      inst: {
        kick: { hi: 150, lo: 42, dec: 0.3 },
        bass: { type: "square", base: 31, cut: 500, env: 900, q: 3, v: 0.25, sub: 0.6 },
        pluck: { type: "sawtooth", base: 60, cut: 1800, dec: 0.2, v: 0.06 },
        lead: { types: ["square", "sawtooth"], cut: 3000, detune: 8, v: 0.12, vib: 20, rel: 0.15 },
        pad: { type: "sawtooth", base: 48, cut: 2200, v: 0.05, detune: 14, atk: 0.03, rel: 0.2 },
      },
      drums: {
        intro: { k: "x.......x.......", r: "x...x...x...x..." },
        rock: { k: "x.x....xx.x.....", s: "....x.......x...", r: "x.x.x.x.x.x.x.x." },
        rock2: { k: "x.x....xx.x..x..", s: "....x.......x..g", h: "x.x.x.x.x.x.x.o." },
        fill: { k: "x.x....xx.x.....", s: "....x...xxx.XXXX", r: "x.x.x.x........." },
        brk: { k: "x...............", r: "x...x...x...x..." },
      },
      hot: { k: "x.x.x.xxx.x.x.x.", s: "..........g....g", h: "xxxxxxxxxxxxxxxx" },
      bass: {
        chug: "x.x.x.x.x.x.x.x.",
        drive: "xxx.xxx.xxx.x5o.",
        long: "x-------x-------",
      },
      arps: {
        riff: [0, null, 1, 0, null, 2, null, 1, 0, null, 1, 0, null, 3, null, 2],
      },
      melodies: {
        A: { bars: ["G4 - C5 - D5 - Eb5 -", "D5 - C5 - G4 - - .", "Ab4 - C5 - Eb5 - F5 -", "D5 - - - Bb4 - - .", "G4 - C5 - D5 - Eb5 F5", "G5 - F5 - Eb5 - D5 -", "C5 - Eb5 - Ab5 - G5 -", "F5 - - - D5 - - ."] },
        B: { bars: ["F5 - Ab5 - C6 - - -", "Eb6 - C6 - Ab5 - - -", "D6 - Bb5 - F5 - - -", "G5 - B5 - D6 - - -", "F5 - Ab5 - C6 - F6 -", "Eb6 - - - C6 - Ab5 -", "F6 - D6 - Bb5 - F5 -", "G5 - - - - - . ."] },
        C: { bars: ["Eb5 - - C6 - - Bb5 -", "Bb5 - - D6 - - F6 -", "Eb6 - - - D6 - C6 -", "D6 - - - Bb5 - G5 -", "C6 - - Eb6 - - D6 -", "D6 - - F6 - - Eb6 D6", "D6 - - - B5 - - -", "G5 - - - - - . ."] },
      },
      sections: {
        intro: { bars: 4, chords: ["C5", "C5", "Ab5", "Bb5"], drums: "intro", bass: "long", arp: "riff", sweep: [0.3, 1], riser: true, hot: false },
        A: { bars: 8, chords: ["Cm", "Cm", "Ab", "Bb"], drums: "rock", bass: "chug", arp: "riff", lead: "A", crash: true, fill: "fill", pad: false },
        B: { bars: 8, chords: ["Fm", "Ab", "Bb", "G"], drums: "rock2", bass: "drive", lead: "B", fill: "fill", riser: true },
        C: { bars: 8, chords: ["Ab5", "Bb5", "C5", "G5", "Ab5", "Bb5", "G5", "G5"], drums: "rock2", bass: "drive", arp: "riff", lead: "C", crash: true, fill: "fill", cut: 1.3, padV: 1.1 },
        brk: { bars: 4, chords: ["Ab", "Fm", "G", "G"], drums: "brk", bass: "long", cut: 0.6, riser: true, padV: 0.9 },
      },
      form: ["intro", "A", "B", "C", "brk", "A", "B", "C"],
      loopFrom: 1,
    },
  ];
  // 曲のデータが正しいか、読み込んだときに確かめる(まちがいは早く見つける)
  for (const t of TRACKS) compiled(t);

  return { TRACKS, master, player, midi, chord };
})();

// ---------- 鳴らす係(ライドで使う) ----------
// 曲の選び方: "random"(おまかせ。走るたびにちがう曲、長く走ると3〜4分ごとに別の曲へ)/ "seq"(順番に)/ 曲の id(その曲だけ)
const CityBgm = (() => {
  const KEY = "city_bgm_track", SEQ = "city_bgm_seq", TR = BgmEngine.TRACKS;
  let ac = null, mst = null, timer = 0, on = false, hot = false, cur = null, curId = null, old = [], switchAt = Infinity;
  const load = (k, d) => {
    try {
      return localStorage.getItem(k) || d;
    } catch (e) {
      return d;
    }
  };
  const save = (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch (e) {}
  };
  let choice = load(KEY, "random");
  if (choice !== "random" && choice !== "seq" && !TR.some((t) => t.id === choice)) choice = "random";
  const byId = (id) => TR.find((t) => t.id === id) || TR[0];
  const auto = () => choice === "random" || choice === "seq";
  const pick = () => {
    if (!auto()) return choice;
    if (choice === "seq") {
      const i = curId ? TR.findIndex((t) => t.id === curId) : +load(SEQ, "-1");
      const n = TR[(i + 1 + TR.length) % TR.length].id;
      save(SEQ, String(TR.findIndex((t) => t.id === n)));
      return n;
    }
    const rest = TR.filter((t) => t.id !== curId);
    return rest[Math.floor(Math.random() * rest.length)].id;
  };
  const play = (id, xf) => {
    const t = ac.currentTime + 0.06;
    if (cur) cur.fadeOut(t, xf || 0.3), old.push(cur);
    cur = BgmEngine.player(ac, mst, byId(id), { t0: t, fade: xf || 0.05 });
    cur.heat(hot);
    curId = id;
    switchAt = auto() ? t + 180 + Math.random() * 60 : Infinity; // 3〜4分で次の曲へ
  };
  const tick = () => {
    const until = ac.currentTime + 0.2;
    if (cur) cur.schedule(until);
    for (const p of old) p.schedule(until);
    old = old.filter((p) => (p.done(ac.currentTime) ? (p.dispose(), false) : true));
    if (cur && ac.currentTime > switchAt) play(pick(), 3);
  };
  return {
    tracks: () => TR.map((t) => ({ id: t.id, name: t.name, bpm: t.bpm })),
    choice: () => choice,
    current: () => curId,
    start() {
      try {
        if (!ac) {
          ac = new (window.AudioContext || window.webkitAudioContext)();
          mst = BgmEngine.master(ac, ac.destination, 0.16);
        }
        if (ac.state === "suspended") ac.resume();
        if (on) return;
        on = true;
        play(curId && !(choice !== "random" && choice !== "seq" && choice !== curId) ? curId : pick(), 0.05);
        timer = setInterval(tick, 60);
        tick();
      } catch (e) {}
    },
    stop() {
      on = false;
      clearInterval(timer);
      if (cur && ac) cur.fadeOut(ac.currentTime + 0.02, 0.25), old.push(cur), (cur = null);
    },
    // 曲の選び方を変える(鳴っていれば、すぐ短いクロスフェードで切りかえる)
    select(v) {
      choice = v;
      save(KEY, v);
      if (on && ac) play(pick(), 1.5);
    },
    // ピンチ・終盤: ドラムを増やし、フィルターを開き、主旋律に1オクターブ上を重ねる
    heat(v) {
      v = !!v;
      if (v === hot) return;
      hot = v;
      if (cur) cur.heat(v);
    },
    ctx: () => ac, // 走る音(js/rideaudio.js)も同じ AudioContext で鳴らす
  };
})();
