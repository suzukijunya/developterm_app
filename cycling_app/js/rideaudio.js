// シティ・デュエルの、走っているときのまわりの音(風・タイヤ・フリーホイール・変速・街のざわめき・
// そばを通る車・昼の鳥・夜の虫)。音のファイルは使わず、すべて WebAudio でその場で作る。
// city.js からは:
//   RideAudio.start(ac)  … BGM と同じ AudioContext を渡す(同じタップで音が出せるようになる)
//   RideAudio.stop()     … 「BGM・効果音」を切ったとき・ゴールしたとき
//   RideAudio.update(st) … 1秒に約20回。st = { v(m/s), ped(脚を回している), sprint, paused, tod("day"/"dusk"/"night"),
//                           fast(早送り), cars: [{ id, d(m), pan(-1〜1) }](近い順に3台まで。id.model.kind があれば、車の種類で音を変える),
//                           xing: { d, pan } | null(いちばん近い、鳴っている踏切),
//                           train: { d, pan, v, dj, hits: [秒…] } | null(いちばん近い電車。hits は車輪がレールの継ぎ目を通る時刻) }
// 重くしないため: 雑音のバッファは最初に1回だけ作って使い回す。ずっと鳴る音のノードは最初に作るだけで、
// あとは setTargetAtTime で大きさ・明るさを変える。新しく作るのは、短い一発の音(カチッ・鳥・虫・すれ違い)だけ。

const RideAudio = (() => {
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

  function create(ac, dest) {
    const sr = ac.sampleRate;
    // ---- 雑音のバッファ(3秒、くり返して使う) ----
    const LEN = Math.floor(sr * 3);
    const mk = () => ac.createBuffer(1, LEN, sr);
    const white = mk(), pink = mk(), brown = mk();
    {
      const w = white.getChannelData(0), p = pink.getChannelData(0), b = brown.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, br = 0;
      for (let i = 0; i < LEN; i++) {
        const x = Math.random() * 2 - 1;
        w[i] = x * 0.5;
        // ピンクの雑音(高い音ほど弱い。風らしい)
        b0 = 0.99886 * b0 + x * 0.0555179;
        b1 = 0.99332 * b1 + x * 0.0750759;
        b2 = 0.969 * b2 + x * 0.153852;
        b3 = 0.8665 * b3 + x * 0.3104856;
        b4 = 0.55 * b4 + x * 0.5329522;
        b5 = -0.7616 * b5 - x * 0.016898;
        p[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362) * 0.11;
        b6 = x * 0.115926;
        // ブラウンの雑音(低いごろごろ)
        br = (br + 0.02 * x) / 1.02;
        b[i] = br * 3.5;
      }
      // くり返しのつなぎ目で音がとばないように、ブラウンの端をそろえる(ゆるい傾きを引く)
      const d = b[LEN - 1] - b[0];
      for (let i = 0; i < LEN; i++) b[i] -= (d * i) / LEN;
    }
    const loop = (buf, off) => {
      const s = ac.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.start(ac.currentTime, off || 0);
      return s;
    };
    const filt = (type, f, q) => {
      const n = ac.createBiquadFilter();
      n.type = type;
      n.frequency.value = f;
      if (q != null) n.Q.value = q;
      return n;
    };
    const gainN = (v) => {
      const g = ac.createGain();
      g.gain.value = v || 0;
      return g;
    };
    const panN = () => (ac.createStereoPanner ? ac.createStereoPanner() : null);
    const set = (prm, v, tc) => prm.setTargetAtTime(v, ac.currentTime, tc || 0.08);

    // ---- 全体の音量(止まっている・一時停止・タブが裏のときは 0) ----
    const master = gainN(0);
    master.connect(dest);
    const LEVEL = 0.11; // BGM が主役。走る音は 30km/h で BGM より 8dB ほど小さく、スプリントでも BGM を超えない

    const srcW = loop(white), srcW2 = loop(white, 1.37), srcP = loop(pink), srcB = loop(brown);

    // ---- 風: ピンクの雑音を、速いほど大きく明るく。ときどき突風 ----
    const windLP = filt("lowpass", 300, 0.5), windHP = filt("highpass", 70, 0.6), windG = gainN(0);
    srcP.connect(windHP).connect(windLP).connect(windG).connect(master);
    // 耳もとの「ひゅー」(速いときだけ。少し高い帯)
    const whisBP = filt("bandpass", 900, 0.9), whisG = gainN(0);
    srcP.connect(whisBP).connect(whisG).connect(master);

    // ---- タイヤ: 低いころころ(ブラウン)と、路面のざらざら(白い雑音の高め) ----
    const tyreLP = filt("lowpass", 160, 0.8), tyreG = gainN(0);
    srcB.connect(tyreLP).connect(tyreG).connect(master);
    const hissBP = filt("bandpass", 2400, 0.6), hissG = gainN(0);
    srcW.connect(hissBP).connect(hissG).connect(master);

    // ---- 遠くの車のごうごう(街のざわめき。速さに関係なく、ずっと小さく) ----
    const rumLP = filt("lowpass", 110, 0.7), rumG = gainN(0);
    srcB.connect(rumLP).connect(rumG).connect(master);

    // ---- 近くの車: 3台ぶんの席。近いほど大きく、近づくときは高く・遠ざかるときは低く(ドップラー) ----
    const slots = [0, 1, 2].map((k) => {
      const bp = filt("bandpass", 650, 0.8), eng = ac.createOscillator(), elp = filt("lowpass", 260, 0.7), eg = gainN(0.35), g = gainN(0), pn = panN();
      eng.type = "sawtooth";
      eng.frequency.value = 48 + k * 7;
      eng.start();
      (k % 2 ? srcW2 : srcW).connect(bp).connect(g);
      eng.connect(elp).connect(eg).connect(g);
      if (pn) g.connect(pn).connect(master);
      else g.connect(master);
      return { bp, eng, g, pn, id: null, d: 99, vr: 0, base: 48 + k * 7, closing: false, close: 0 };
    });
    const prevD = new WeakMap(); // 車 → 前回の距離(近づく速さを求める)
    const slotPick = [null, null, null];

    // ---- 一発の音の材料(最初に作っておく) ----
    // フリーホイールのカチッ(4種類。毎回少しちがう)
    const clicks = [0, 1, 2, 3].map((k) => {
      const n = Math.floor(sr * 0.014), buf = ac.createBuffer(1, n, sr), d = buf.getChannelData(0);
      const f1 = 3300 + k * 260, f2 = 5200 + k * 170;
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr, env = Math.exp(-t * 650);
        lp += ((Math.random() * 2 - 1) - lp) * 0.35;
        d[i] = env * (0.55 * Math.sin(2 * Math.PI * f1 * t) + 0.25 * Math.sin(2 * Math.PI * f2 * t) + 0.45 * lp);
      }
      return buf;
    });
    const clickBus = gainN(0.3);
    clickBus.connect(master);
    const oneBus = gainN(1); // 鳥・虫・すれ違い・変速
    oneBus.connect(master);
    // すれ違いの「ざっ」(0.7秒の雑音。高い所から下がる帯を通す)
    const whBuf = (() => {
      const n = Math.floor(sr * 0.7), buf = ac.createBuffer(1, n, sr), d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      return buf;
    })();

    // ---- 踏切の警報機(カンカン): 高さのちがう2つの金属の音を交互に。1組(2打)で約0.7秒 ----
    const bellBufs = [760, 655].map((f0) => {
      const n = Math.floor(sr * 0.5), buf = ac.createBuffer(1, n, sr), d = buf.getChannelData(0);
      const PT = [[1, 1, 7], [2.73, 0.45, 12], [5.21, 0.25, 20], [8.4, 0.1, 30]]; // 倍音(ずらした金属の響き)・強さ・消える速さ
      let pk = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        let v = 0;
        for (const [m, a, k] of PT) v += a * Math.exp(-t * k) * Math.sin(2 * Math.PI * f0 * m * t);
        v *= Math.min(1, t / 0.002); // 打った瞬間の立ち上がり
        if (t < 0.004) v += (Math.random() * 2 - 1) * 0.35 * (1 - t / 0.004); // 打った「コッ」
        d[i] = v;
        pk = Math.max(pk, Math.abs(v));
      }
      for (let i = 0; i < n; i++) d[i] *= 0.6 / pk;
      return buf;
    });
    const bellG = gainN(0), bellLP = filt("lowpass", 6000, 0.5), bellPan = panN();
    bellG.connect(bellLP);
    if (bellPan) bellLP.connect(bellPan).connect(master);
    else bellLP.connect(master);
    // ---- 電車: 低いごうごう(ブラウンの雑音)・車輪とレールのしゃー(白い雑音の帯)・継ぎ目のガタン(一発の音) ----
    const trLP = filt("lowpass", 160, 0.8), trG = gainN(0), trBP = filt("bandpass", 1100, 0.7), trHG = gainN(0), trPan = panN(), trBus = gainN(1);
    srcB.connect(trLP).connect(trG).connect(trBus);
    srcW2.connect(trBP).connect(trHG).connect(trBus);
    if (trPan) trBus.connect(trPan).connect(master);
    else trBus.connect(master);
    const clackBufs = [0, 1].map((k) => {
      const n = Math.floor(sr * 0.09), buf = ac.createBuffer(1, n, sr), d = buf.getChannelData(0);
      let ph = 0, lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr, f = (k ? 62 : 74) * (1 - 0.35 * Math.min(1, t / 0.06));
        ph += (2 * Math.PI * f) / sr;
        lp += ((Math.random() * 2 - 1) - lp) * 0.45;
        d[i] = 0.75 * Math.exp(-t * 45) * Math.sin(ph) + 0.35 * Math.exp(-t * 140) * lp;
      }
      return buf;
    });
    let bellNext = 0, bellK = 0;
    function strike(t, k) {
      const s = ac.createBufferSource();
      s.buffer = bellBufs[k];
      s.playbackRate.value = 0.995 + Math.random() * 0.01;
      s.connect(bellG);
      s.start(t);
      dbg.bell++;
    }
    function clack(t, amp) {
      const s = ac.createBufferSource(), g = gainN(amp);
      s.buffer = clackBufs[(Math.random() * 2) | 0];
      s.playbackRate.value = 0.92 + Math.random() * 0.16;
      s.connect(g).connect(trBus);
      s.start(t);
      dbg.clack++;
    }

    // ---- 状態 ----
    let gust = 1, gustT = 1, gustNext = 0, nextClick = 0, wasSprint = false, birdAt = 0, bugAt = 0, bugPh = 0, lastT = 0;
    const dbg = { master: 0, wind: 0, windCut: 0, whis: 0, tyre: 0, hiss: 0, rumble: 0, clickRate: 0, clicks: 0, gear: 0, birds: 0, bugs: 0, whoosh: 0, cars: [], bell: 0, bellG: 0, clack: 0, trainG: 0, updMs: 0, updN: 0 };

    function oneShotClick(t, amp) {
      const s = ac.createBufferSource(), g = gainN(amp);
      s.buffer = clicks[(Math.random() * 4) | 0];
      s.playbackRate.value = 0.94 + Math.random() * 0.12;
      s.connect(g).connect(clickBus);
      s.start(t);
      dbg.clicks++;
    }
    // 変速(スプリントの踏み出し): カチ、カチャッ と、チェーンの小さなじゃらっ
    function gearShift() {
      const t = ac.currentTime + 0.01;
      oneShotClick(t, 1.3);
      oneShotClick(t + 0.045, 0.9);
      const s = ac.createBufferSource(), bp = filt("bandpass", 1700, 1.6), g = gainN(0);
      s.buffer = whBuf;
      g.gain.setValueAtTime(0, t + 0.05);
      g.gain.linearRampToValueAtTime(0.05, t + 0.07);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.2);
      s.connect(bp).connect(g).connect(oneBus);
      s.start(t + 0.05, Math.random() * 0.3, 0.2);
      dbg.gear++;
    }
    // すれ違う車の「ざっ」: 近いほど大きく、高い音から低い音へ下がる
    function whoosh(d, pan, rel) {
      const t = ac.currentTime + 0.01, s = ac.createBufferSource(), bp = filt("bandpass", 1500, 1.1), g = gainN(0), pn = panN();
      const amp = clamp(0.5 / (1 + d / 3.5), 0.04, 0.45) * clamp(rel / 10, 0.5, 1.4);
      s.buffer = whBuf;
      bp.frequency.setValueAtTime(1600 + rel * 25, t);
      bp.frequency.exponentialRampToValueAtTime(420, t + 0.55);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(amp, t + 0.08);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
      s.connect(bp).connect(g);
      if (pn) pn.pan.setValueAtTime(clamp(pan, -1, 1), t), pn.pan.linearRampToValueAtTime(clamp(pan * 0.3, -1, 1), t + 0.6), g.connect(pn).connect(oneBus);
      else g.connect(oneBus);
      s.start(t);
      s.stop(t + 0.65);
      dbg.whoosh++;
    }
    // 昼の鳥: 2〜5音の、高い所でさえずる短い歌
    function bird(quiet) {
      const t = ac.currentTime + 0.02, o = ac.createOscillator(), g = gainN(0), pn = panN();
      o.type = "sine";
      const base = 2600 + Math.random() * 2200, n = 2 + ((Math.random() * 4) | 0), amp = (quiet ? 0.025 : 0.045) * (0.6 + Math.random() * 0.6);
      let tt = t;
      o.frequency.setValueAtTime(base, t);
      for (let k = 0; k < n; k++) {
        const len = 0.05 + Math.random() * 0.08, up = Math.random() < 0.6;
        o.frequency.setValueAtTime(base * (up ? 0.85 : 1.15), tt);
        o.frequency.exponentialRampToValueAtTime(base * (up ? 1.25 : 0.8), tt + len);
        g.gain.setValueAtTime(0, tt);
        g.gain.linearRampToValueAtTime(amp, tt + 0.012);
        g.gain.linearRampToValueAtTime(0, tt + len);
        tt += len + 0.03 + Math.random() * 0.06;
      }
      o.connect(g);
      if (pn) (pn.pan.value = Math.random() * 1.6 - 0.8), g.connect(pn).connect(oneBus);
      else g.connect(oneBus);
      o.start(t);
      o.stop(tt + 0.05);
      dbg.birds++;
    }
    // 夜の虫(こおろぎ風): 4.4kHzくらいの音を、3つ続けて短く
    function bug(k) {
      const t = ac.currentTime + 0.02, o = ac.createOscillator(), g = gainN(0), pn = panN();
      o.type = "sine";
      o.frequency.value = k ? 4650 : 4300;
      const amp = 0.014 + Math.random() * 0.01;
      for (let i = 0; i < 3; i++) {
        const a = t + i * 0.045;
        g.gain.setValueAtTime(0, a);
        g.gain.linearRampToValueAtTime(amp, a + 0.008);
        g.gain.linearRampToValueAtTime(0, a + 0.032);
      }
      o.connect(g);
      if (pn) (pn.pan.value = k ? 0.55 : -0.5), g.connect(pn).connect(oneBus);
      else g.connect(oneBus);
      o.start(t);
      o.stop(t + 0.17);
      dbg.bugs++;
    }

    function update(st, audible) {
      const t0 = typeof performance !== "undefined" ? performance.now() : 0;
      const now = ac.currentTime, dt = clamp(now - (lastT || now), 0, 0.5);
      lastT = now;
      muted = false;
      const live = audible && !st.paused;
      const mv = live ? LEVEL : 0;
      set(master.gain, mv, live ? 0.25 : 0.06);
      dbg.master = mv;
      const v = live ? Math.max(0, st.v || 0) : 0;
      const tod = st.tod || "day";
      // 突風: 1〜3秒ごとに強さを決め直して、なめらかに寄せる
      if (now >= gustNext) (gustT = 0.75 + Math.random() * 0.6 + (Math.random() < 0.15 ? 0.45 : 0)), (gustNext = now + 1 + Math.random() * 2);
      gust += (gustT - gust) * Math.min(1, dt * 1.4);
      // 風: 40km/h(11.1m/s)で x=1。大きさは速さの2乗、スプリント中は少し強く
      const x = clamp(v / 11.1, 0, 1.6), sp = st.sprint ? 0.95 : 1;
      const wind = v < 0.4 ? 0 : 0.5 * Math.pow(x, 1.7) * sp * gust, cut = 220 + 1500 * x * (0.8 + 0.2 * gust) * (st.sprint ? 1.15 : 1);
      set(windG.gain, wind, 0.12);
      set(windLP.frequency, cut, 0.12);
      const whis = v < 3 ? 0 : 0.18 * clamp((x - 0.35) / 0.9, 0, 1.4) * sp * gust;
      set(whisG.gain, whis, 0.12);
      set(whisBP.frequency, 700 + 700 * x * gust, 0.15);
      // タイヤ
      const y = clamp(v / 10, 0, 1.5);
      const tyre = 0.32 * y, hiss = 0.03 * Math.pow(y, 1.5);
      set(tyreG.gain, tyre);
      set(tyreLP.frequency, 110 + 200 * y);
      set(hissG.gain, hiss);
      // 街のざわめき(夜は静か)
      const rum = live ? (tod === "night" ? 0.06 : tod === "dusk" ? 0.09 : 0.12) : 0;
      set(rumG.gain, rum, 0.5);
      Object.assign(dbg, { wind, windCut: cut, whis, tyre, hiss, rumble: rum });

      // フリーホイール: 脚を止めて進んでいるとき。車輪1回転(2.1m)で12回カチッ。速いと音がつながるので40回/秒まで
      const coast = live && !st.ped && v > 0.5;
      const rate = coast ? clamp((v / 2.1) * 12, 2, 40) : 0;
      dbg.clickRate = rate;
      if (coast) {
        if (nextClick < now) nextClick = now + 0.02;
        const amp = 0.7 + 0.5 * clamp(rate / 40, 0, 1);
        while (nextClick < now + 0.12) {
          oneShotClick(nextClick, amp * (0.8 + Math.random() * 0.4));
          nextClick += (1 / rate) * (0.96 + Math.random() * 0.08);
        }
      } else nextClick = 0;

      // 変速: スプリントを始めた瞬間に1回
      const spOn = live && !!st.sprint && !!st.ped;
      if (spOn && !wasSprint) gearShift();
      wasSprint = spOn;

      // 近くの車(早送り中は鳴らさない)
      const cars = live && !st.fast ? st.cars || [] : [];
      dbg.cars = [];
      // 同じ車は同じ席のまま(近い順が入れかわっても、音がとぎれない)。空いた席に新しい車を入れる
      const pick = slotPick;
      for (let k = 0; k < slots.length; k++) pick[k] = null;
      for (const c of cars) {
        const k = slots.findIndex((sl) => sl.id === c.id);
        if (k >= 0) pick[k] = c;
      }
      for (const c of cars) {
        if (pick.includes(c)) continue;
        const k = pick.findIndex((p, i) => !p && !cars.some((o) => o.id === slots[i].id));
        if (k >= 0) pick[k] = c;
      }
      for (let k = 0; k < slots.length; k++) {
        const sl = slots[k], c = pick[k];
        if (!c) {
          set(sl.g.gain, 0, 0.15);
          sl.id = null;
          continue;
        }
        const pd = prevD.get(c.id);
        const vr = pd != null && dt > 0 ? clamp((c.d - pd) / dt, -40, 40) : 0; // +: 遠ざかる
        prevD.set(c.id, c.d);
        // すれ違い: 近づいていたのが遠ざかりはじめた所(いちばん近い所)で、近ければ「ざっ」
        const fresh = sl.id !== c.id;
        if (fresh) sl.close = 0;
        if (vr < 0) sl.close = Math.max(sl.close, -vr); // 近づいてくる速さの最大
        if (!fresh && sl.closing && vr > 0.5 && c.d < 9 && sl.close > 3) whoosh(c.d, c.pan, sl.close);
        sl.closing = fresh ? vr < 0 : vr < -0.5 ? true : vr > 0.5 ? false : sl.closing;
        if (!sl.closing) sl.close = 0;
        sl.id = c.id;
        sl.vr += (vr - sl.vr) * (fresh ? 1 : 0.6);
        const dop = clamp(343 / (343 + sl.vr * 2.5), 0.75, 1.3); // 少し大げさに
        // 車の種類で音を変える(id は街の車そのもの。車種が決まっていれば id.model.kind に種類が入っている):
        // スポーツカーは低く太く大きく、トラックは低めで大きめ、軽は少し高い音
        const kd = c.id && c.id.model ? c.id.model.kind : "", deep = kd === "sport" ? 0.58 : kd === "truck" ? 0.72 : kd === "kei" || kd === "ktruck" ? 1.25 : 1;
        const g = (0.2 * (kd === "sport" ? 1.7 : kd === "truck" ? 1.35 : 1)) / (1 + (c.d / 9) ** 2);
        set(sl.g.gain, g, fresh ? 0.03 : 0.08);
        set(sl.bp.frequency, 650 * dop * (kd === "sport" ? 0.7 : 1), 0.06);
        set(sl.eng.frequency, sl.base * dop * deep, 0.06);
        if (sl.pn) set(sl.pn.pan, clamp(c.pan, -0.9, 0.9), 0.06);
        dbg.cars.push({ d: +c.d.toFixed(1), g: +g.toFixed(4), dop: +dop.toFixed(3) });
      }

      // 踏切の警報機: 近いほど大きく明るい。左右は踏切のある側。交互に 2.8回/秒 打つ(1組 約0.7秒)
      const xg = live ? st.xing : null;
      if (xg && xg.d < 400) {
        const near = 1 / (1 + (xg.d / 26) ** 2), g = 0.9 * Math.max(near, 0.015 * (1 - xg.d / 400));
        set(bellG.gain, g, 0.08);
        set(bellLP.frequency, 1500 + 7500 * near, 0.1);
        if (bellPan) set(bellPan.pan, clamp(xg.pan, -0.85, 0.85), 0.08);
        if (bellNext < now) bellNext = now + 0.03;
        while (bellNext < now + 0.15) strike(bellNext, bellK++ & 1), (bellNext += 0.357);
        dbg.bellG = g;
      } else {
        set(bellG.gain, 0, 0.2);
        bellNext = 0;
        dbg.bellG = 0;
      }
      // 電車: 近いほど大きい。継ぎ目の音は、自分のそばの継ぎ目を車輪が通る時刻に(早送り中は鳴らさない)
      const tr = live ? st.train : null;
      if (tr) {
        const k = 1 / (1 + (tr.d / 22) ** 2), sp = clamp(tr.v / 20, 0.15, 1.3);
        set(trG.gain, 0.6 * k * sp, 0.12);
        set(trLP.frequency, 110 + 300 * k, 0.12);
        set(trHG.gain, 0.1 * k * sp * sp, 0.12);
        if (trPan) set(trPan.pan, clamp(tr.pan, -0.85, 0.85), 0.1);
        if (!st.fast) {
          const amp = (0.9 / (1 + (tr.dj / 9) ** 2)) * sp;
          if (amp > 0.01) for (const h of tr.hits || []) if (h >= 0 && h < 1) clack(now + 0.02 + h, amp * (0.85 + Math.random() * 0.3));
        }
        dbg.trainG = 0.6 * k * sp;
      } else set(trG.gain, 0, 0.3), set(trHG.gain, 0, 0.3), (dbg.trainG = 0);

      // 鳥(昼・夕方)と虫(夜)
      if (live && tod !== "night") {
        if (!birdAt) birdAt = now + 2 + Math.random() * 4;
        if (now >= birdAt) bird(tod === "dusk"), (birdAt = now + (tod === "dusk" ? 9 + Math.random() * 14 : 3 + Math.random() * 6));
      } else birdAt = 0;
      if (live && tod === "night") {
        if (!bugAt) bugAt = now + 1;
        if (now >= bugAt) {
          bug(bugPh & 1);
          bugPh++;
          // ひとしきり鳴いたら、少し休む
          bugAt = now + (bugPh % 9 === 0 ? 2.5 + Math.random() * 3 : 0.42 + Math.random() * 0.25);
        }
      } else bugAt = 0;

      if (t0) (dbg.updMs += performance.now() - t0), dbg.updN++;
    }
    let muted = false;
    function mute() {
      if (muted) return;
      muted = true;
      set(master.gain, 0, 0.06);
      dbg.master = 0;
      nextClick = 0;
      wasSprint = false;
      bellNext = 0;
    }
    return { ac, update, mute, gearShift, debug: () => dbg };
  }

  let eng = null, on = false, hidden = typeof document !== "undefined" && document.hidden;
  if (typeof document !== "undefined")
    document.addEventListener("visibilitychange", () => {
      hidden = document.hidden;
      if (hidden && eng) eng.mute();
    });
  return {
    start(ac) {
      if (!ac) return;
      try {
        if (!eng || eng.ac !== ac) eng = create(ac, ac.destination);
        on = true;
      } catch (e) {
        eng = null;
      }
    },
    stop() {
      on = false;
      if (eng) eng.mute();
    },
    update(st) {
      if (!eng || !st) return;
      try {
        if (on && !hidden) eng.update(st, true);
        else eng.mute();
      } catch (e) {}
    },
    on: () => on && !!eng,
    create, // 試験用: OfflineAudioContext で音を書き出す
    debug: () => (eng ? eng.debug() : null),
  };
})();
