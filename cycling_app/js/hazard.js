// 落ちてくる物(js/hazard.js): 異世界のコース「マグマの谷」で、コースの上に落ちてくる物。レース(js/kart/street.js)から呼ばれる。
// 形・色・動き・名前は、このアプリのオリジナル(ほかのゲームの絵・動き・名前は使わない)。
//  meteor 隕石    : 道の先の空から、火の尾を引いて落ちてくる大きな岩。落ちる所に、2.6秒前から赤い輪・光の柱・下向きの矢印が出る。
//                   落ちた瞬間に輪の中にいると、大きなダメージ(🔥あつい)。すぐ外にいると、爆風で横へ押されてよろける(ダメージはない)。
//                   岩は 9秒 道に残り(割れ目の赤い光が、だんだん冷える)、ぶつかると砕ける
//  rock   落石    : 谷の岩壁から、岩が2〜3個 落ちてくる(黄色い輪)。10秒 道に残り、ぶつかると砕ける
//  lava   溶岩はね: 橋の下の溶岩の海から、溶岩の玉が1〜3個 はね上がって、橋の上に落ちる(だいだいの輪)。
//                   落ちた所は 5.5秒「溶岩だまり」になって燃え、ふむと 🔥あつい(ほかの しるし と反応する)。冷えると黒くなって消える
// どこで何が落ちるかは、ワールド(js/world.js の hz)が決める。決まりは全員同じ: ほかの選手の先にも落ちるし、ほかの選手も輪を見てよける(ときどき見落とす)。
// 落ちる場所は「その区間を走っている選手が、落ちるころに着く所の、前後」(しるしは 2秒ほど前から道の先に見えるので、見てからよけられる)。
// 宝箱の列・ブーストレーン・門・ジャンプ台のまわり・岩のアーチの下には落とさない。近くに、もう落ちてくる物があるときは、待つ。
// 「はさみうち」は作らない: 道に岩・隕石が残っている所(前後 26m)には落とさず、まとめて落ちる物は、まっすぐ通れる すき間 が必ず残るように落とす。
// 続けては当たらない: 何かに当たってから 1.5秒 の間は、残った岩にぶつかっても、岩が砕けるだけ。
// 集団で走っている選手は、1つを「全員の分」として数える(集団に、人数ぶん続けて落とさない)。
// ほかに、当たらない飾り: 空の流れ星(隕石の区間)・橋のわきで はねる溶岩(溶岩はねの区間)。
// 物は、はじめに決まった数だけ作って使い回す(走っている間に、新しく作らない)
const Hazard = (() => {
  // warn: 輪が出てから落ちるまでの秒 / rad: 落ちた瞬間に当たる半径m / blast: 爆風の届く半径m / rest: 道に残る秒 / hot: 溶岩だまりが熱い秒 /
  // hitR: 残った岩・溶岩だまりに当たる半径m / gap: 1人あたり、次に落ちてくるまでの秒 / lead: その人が着く所から、何m先に落とすか(負は手前) / lo〜hi: 落とす横の範囲(走る線から右へ m)
  const KD = {
    meteor: { warn: 2.6, rad: 1.9, blast: 4.0, rest: 9, hot: 0, hitR: 1.45, gap: [8, 12], lead: [-3, 9], lo: 1.1, hi: 6.1 },
    rock: { warn: 1.8, rad: 1.05, blast: 0, rest: 10, hot: 0, hitR: 0.9, gap: [6, 8.5], lead: [-2, 9], lo: 0.4, hi: 6.8 },
    lava: { warn: 1.8, rad: 1.05, blast: 0, rest: 7, hot: 5.5, hitR: 1.1, gap: [6, 9], lead: [-2, 7], lo: 0.3, hi: 6.9 },
  };
  // 輪と光の柱の色(明るさは 1 より上 = 光って見える)
  const RING = { meteor: [3.2, 0.42, 0.1], rock: [2.6, 1.5, 0.22], lava: [3.0, 0.95, 0.08] };
  const ROCK = [0.088, 0.073, 0.075]; // 落石の色(黒っぽい岩)
  const BEAM = { meteor: 0.2, rock: 0.1, lava: 0.15 }; // 光の柱の明るさ(輪の色に掛ける)
  // 区間に入るときの知らせ(画面の上の大きな文字): [見出し, 説明, 色]
  const TELL = {
    meteor: ["隕石に注意", "赤い輪が出たら、輪の外へ", "#ff7a4a"],
    rock: ["落石に注意", "黄色い輪に岩が落ちる。道に残った岩もよけよう", "#ffc23a"],
    lava: ["溶岩はねに注意", "だいだいの輪と、燃えている溶岩だまりをよけよう", "#ff9a3d"],
  };
  const MAXE = 22, NSP = 36, NTR = 96, NBL = 14, NFX = 8, NPD = 12, MID = 3.6; // MID: 道のまん中(走る線から右へ m)
  let H = null, C = null, T3 = null, G = null, on = false, auto = true;
  let Z = [], E = [], TH = [], IN = [], sky = [], fount = [], fxs = [];
  let skyT = 0, fountT = 0, tNow = 0, tSim = 0, HT = [], vseed = 20270125, blastTold = false, pudTold = false; // tSim: レースの中の時間 / HT: 選手ごとの、さいごに当たった時刻
  let stat = {}; // 試験用の数: 落とした数(add)・じかに当たった数(hit)・爆風(blast)・溶岩だまり(scald)・残った岩にぶつかった数(bump)。me が付くのは自分
  const vr = () => ((vseed = (vseed * 16807) % 2147483647) / 2147483647); // 見た目だけの乱数(レースの乱数は使わない)
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  let V1, V2, V3, S1, Q1, QY, QI, UP, M4, CL, P0;

  // ---------- 始める・終わる ----------
  // h: レースから受け取る道具 { C, root, WR, R(), rnd, out, busy, miss, hit, dmg, mark, mulV, burst, snd, pop, tell, shake, burn }
  function start(h) {
    stop();
    const hz = h && h.WR && h.WR.hz;
    if (!hz || !hz.length || !h.root) return;
    (H = h), (C = h.C), (T3 = C.THREE);
    (V1 = new T3.Vector3()), (V2 = new T3.Vector3()), (V3 = new T3.Vector3()), (S1 = new T3.Vector3()), (P0 = new T3.Vector3());
    (Q1 = new T3.Quaternion()), (QY = new T3.Quaternion()), (QI = new T3.Quaternion()), (UP = new T3.Vector3(0, 1, 0)), (M4 = new T3.Matrix4()), (CL = new T3.Color());
    Z = hz.map((z) => ({ kind: z.kind, a0: z.a0, a1: z.a1, told: false, quiet: false }));
    for (const z of Z) if (Z.some((o) => o !== z && o.kind === z.kind && o.a1 <= z.a0 && z.a0 - o.a1 < 300)) z.quiet = z.told = true;
    E = [];
    for (let i = 0; i < MAXE; i++) E.push({ on: false, gq: new T3.Quaternion(), ax: new T3.Vector3(0, 1, 0), dir: new T3.Vector3(0, 1, 0) });
    sky = [];
    for (let i = 0; i < 5; i++) sky.push({ on: false, d: new T3.Vector3(), q: new T3.Quaternion() });
    fount = [];
    for (let i = 0; i < 6; i++) fount.push({ on: false });
    fxs = [];
    for (let i = 0; i < NFX; i++) fxs.push({ on: false, q: new T3.Quaternion() });
    (TH = []), (IN = []), (HT = []), (skyT = 1), (fountT = 0.5), (tNow = 0), (tSim = 0), (blastTold = false), (pudTold = false), (auto = true), (stat = {});
    build();
    on = true;
  }
  // 形と材質は、レースの入れ物(root)の中に作ってある。捨てるのは、レースの片づけ(cleanup)がまとめてやる
  function stop() {
    (on = false), (G = null), (H = null), (Z = []), (E = []), (sky = []), (fount = []), (fxs = []);
  }
  const zoneAt = (al) => {
    for (const z of Z) if (al >= z.a0 && al <= z.a1) return z;
    return null;
  };
  const nearMe = (x, z) => {
    const p = C.me.g.position;
    return Math.hypot(x - p.x, z - p.z);
  };

  // ---------- 走りの計算(レースの step から。dt = レースの中の時間) ----------
  function step(s, dt) {
    if (!on) return;
    const R = H.R(), M = R[0];
    tSim += dt;
    // この先に何が落ちてくるかを、区間に入る少し前に知らせる(ほかの大きな文字が出ている間は、待つ)
    for (const z of Z) if (!z.told && M.along > z.a0 - 45 && M.along < z.a1 && H.tell(TELL[z.kind][0], TELL[z.kind][1], TELL[z.kind][2])) (z.told = true), H.snd("hzwarn");
    // 選手ごとに、次に落ちてくるまでの時間を数える(区間の中を走っている間だけ。転んでいる間・復帰の直後・止まっている間は数えない)
    if (auto)
      for (let i = 0; i < R.length; i++) {
        const r = R[i];
        if (TH[i] == null) (TH[i] = 1.2 + H.rnd() * 2.5), (IN[i] = false);
        if (H.out(r) || r.crash || r.invT > 0 || r.towT > 0 || !(r.v > 2.5)) continue;
        const z = zoneAt(r.along + r.v);
        if (!z) {
          if (IN[i]) (IN[i] = false), (TH[i] = 1.2 + H.rnd() * 2.5);
          continue;
        }
        IN[i] = true;
        if ((TH[i] -= dt) > 0) continue;
        const K = KD[z.kind];
        TH[i] = threat(z, r) ? K.gap[0] + H.rnd() * (K.gap[1] - K.gap[0]) : 0.7 + H.rnd() * 0.8;
      }
    for (const e of E) {
      if (!e.on) continue;
      e.t += dt;
      if (e.st === 0) {
        if (e.t >= e.T) land(e);
        continue;
      }
      const K = e.K;
      if (e.t >= K.rest) {
        e.on = false;
        continue;
      }
      if (e.kind === "lava") {
        // 溶岩だまり: 熱い間に ふむと 🔥(1つの溶岩だまりで、1人1回)
        if (e.t >= K.hot) continue;
        for (let i = 0; i < R.length; i++) {
          const r = R[i], bit = 1 << i;
          if (e.done & bit || H.out(r) || r.crash || Math.abs(r.along - e.along) > K.hitR + 0.1 || Math.abs(r.side - e.side) > K.hitR) continue;
          e.done |= bit;
          if (r.invT > 0 || r.towT > 0 || tSim - (HT[i] == null ? -9 : HT[i]) < 1) continue;
          note("scald", r, e);
          scald(r);
        }
      } else if (e.t < K.rest - 0.5) {
        // 残った岩: ぶつかると砕ける(復帰の直後で点滅している人・落ちた瞬間に当たった人は、当たらずに通りぬける)。
        // 続けては当たらない: 何かに当たってから 1.5秒 の間は、岩は砕けるだけ(少し遅くなる。ダメージはない)
        for (let i = 0; i < R.length; i++) {
          const r = R[i];
          if (e.done & (1 << i) || H.out(r) || r.crash || r.invT > 0 || r.towT > 0 || Math.abs(r.along - e.along) > K.hitR + 0.15 || Math.abs(r.side - e.side) > K.hitR) continue;
          e.on = false;
          note("bump", r, e);
          if (tSim - (HT[i] == null ? -9 : HT[i]) < 1.5) cnt("soft_" + e.kind, r), H.mulV(r, 0.96);
          else if (((HT[i] = tSim), H.hit(r, "rock"))) cnt("bump_" + e.kind, r);
          if (nearMe(e.x, e.z) < 160) chips(e.x, e.y + e.rv * 0.5, e.z, e.rv, e.kind === "meteor" && e.t < 5), H.snd("crack", clamp(1.2 - nearMe(e.x, e.z) / 60, 0.15, 1));
          break;
        }
      }
    }
  }
  // 自分がゴールしたあと(js/kart/street.js から毎コマ): 落ちてくる途中の物と、道に残った岩・溶岩だまりの時間だけを進める(見た目だけ)。
  // 新しくは落とさない。当たり・爆風・溶岩だまりの熱さ・残った岩にぶつかるのは、もう計算しない(ゴールのあとは、当たりの計算をしない決まり)。
  // 前は、ゴールした瞬間に、落ちてくる途中の隕石・岩・溶岩の玉が空中で止まり、輪も点滅し続け、道の岩も消えなかった
  function coast(dt) {
    if (!on) return;
    tSim += dt;
    for (const e of E) {
      if (!e.on) continue;
      e.t += dt;
      if (e.st === 0) {
        if (e.t >= e.T) land(e, true);
      } else if (e.t >= e.K.rest) e.on = false;
    }
  }
  // その選手の少し先に、落とす。落とせたら true(場所がない・近くにもう落ちてくる物がある・使える物がないときは false)
  function threat(z, r) {
    const K = KD[z.kind], L = C.routeLen(), R = H.R(), al0 = r.along + Math.max(5, r.v) * K.warn, over = (z.kind === "rock" && H.WR.over) || [];
    for (const e of E) if (e.on && e.st === 0 && Math.abs(e.along - al0) < 42) return false;
    for (let tr = 0; tr < 4; tr++) {
      const al = al0 + K.lead[0] + H.rnd() * (K.lead[1] - K.lead[0]) + tr * 3;
      if (al < z.a0 || al > z.a1 || al > L - 70 || H.busy(al) || over.some((a) => Math.abs(a - al) < 10)) continue;
      // 道に岩・隕石が残っている所(前後 26m)には、落とさない(岩をよけた先に、すぐ次が落ちてくる「はさみうち」を作らない)
      if (E.some((e) => e.on && e.st === 1 && e.kind !== "lava" && e.K.rest - e.t > 1.5 && Math.abs(e.along - al) < 26)) continue;
      // 4割は、その選手の走っている線の上へ。あとは、道のどこか
      const sd = clamp(H.rnd() < 0.42 ? r.side + (H.rnd() - 0.5) * 1.4 : K.lo + H.rnd() * (K.hi - K.lo), K.lo, K.hi);
      if (crowd(al, sd, K.rad + 1) || !way(al, sd, K.rad)) continue;
      const e = add(z.kind, al, sd, r, 0, 0);
      if (!e) return false;
      if (z.kind === "rock") {
        // 落石は、同じ壁から 2〜3個(少しずつ遅れて、前後・左右にばらけて落ちる)
        const n = 1 + (H.rnd() < 0.25 ? 1 : 0);
        for (let k = 0; k < n; k++) {
          const a2 = al + 2 + H.rnd() * 7, s2 = clamp(sd + (H.rnd() < 0.5 ? -1 : 1) * (2.1 + H.rnd() * 1.6), K.lo, K.hi);
          if (a2 > z.a1 || H.busy(a2) || over.some((a) => Math.abs(a - a2) < 10) || crowd(a2, s2, K.rad + 0.8) || !way(a2, s2, K.rad)) continue;
          add("rock", a2, s2, r, 0.24 * (k + 1), e.wall);
        }
      } else if (z.kind === "lava" && H.rnd() < 0.55) {
        // 溶岩はねは、ときどき 2〜3個 まとめて はねる(少しずつ遅れて、ばらばらの所へ)
        const n = 1 + (H.rnd() < 0.35 ? 1 : 0);
        for (let k = 0; k < n; k++) {
          const a2 = al + (H.rnd() - 0.3) * 12, s2 = K.lo + H.rnd() * (K.hi - K.lo);
          if (a2 < z.a0 || a2 > z.a1 || H.busy(a2) || crowd(a2, s2, K.rad + 0.9) || !way(a2, s2, K.rad)) continue;
          add("lava", a2, s2, r, 0.12 + 0.3 * H.rnd() * (k + 1), 0);
        }
      }
      // 近くを走っている選手(集団)は、この1つを「自分の分」として数える(集団に、人数ぶん続けて落とさない)
      for (let j = 0; j < R.length; j++) {
        const o = R[j];
        if (o !== r && !H.out(o) && Math.abs(o.along + Math.max(5, o.v) * K.warn - al) < 32) TH[j] = Math.max(TH[j] || 0, K.gap[0] * (0.55 + 0.45 * H.rnd()));
      }
      // 自分の先に落ちてくる: 音で知らせる
      const dM = al - R[0].along;
      if (dM > 0 && dM < 70) H.snd("hzwarn", clamp(1.2 - dM / 80, 0.3, 1)), cnt("seen_" + z.kind, null), r === R[0] && cnt("mine_" + z.kind, null);
      return true;
    }
    return false;
  }
  const R0 = () => H.R()[0];
  const cnt = (k, r) => ((stat[k] = (stat[k] || 0) + 1), r === R0() && (stat[k + "Me"] = (stat[k + "Me"] || 0) + 1));
  // (試験用) 当たったときの様子を、60件まで残す
  const note = (k, r, e) => {
    const L = stat.log || (stat.log = []), i = H.R().indexOf(r);
    if (L.length < 60) L.push({ k, i, kind: e.kind, t: +e.t.toFixed(2), es: +e.side.toFixed(2), rs: +r.side.toFixed(2), ts: +r.tSide.toFixed(2), v: +r.v.toFixed(1), blind: !!(e.blind & (1 << i)), b0: !!((e.blind0 || 0) & (1 << i)), d: +(e.along - r.along).toFixed(1), wob: r.wobT > 0, rev: r.revT > 0, lo: +r.lo.toFixed(2), hi: +r.hi.toFixed(2) });
  };
  const crowd = (al, sd, m) => E.some((e) => e.on && Math.abs(e.along - al) < 4.5 && Math.abs(e.side - sd) < m + e.K.hitR);
  // (al, sd) に半径 rad の物を落としても、前後 30m の物と合わせて、まっすぐ通れる すき間(幅 0.8m 以上)が道に残るか。
  // 残らない所には落とさない(右へよけた先が、ちょうど次の岩…という「はさみうち」を作らない)
  const WAY = [];
  function way(al, sd, rad) {
    const M = H.R()[0];
    let n = 0;
    const put = (a, b) => {
      const w = WAY[n] || (WAY[n] = [0, 0]);
      n++;
      (w[0] = a), (w[1] = b);
    };
    put(sd - rad, sd + rad);
    for (const e of E) {
      if (!e.on || Math.abs(e.along - al) > 30) continue;
      const K = e.K, rr = e.st === 0 ? K.rad : e.kind === "lava" ? (e.t < K.hot - 1 ? K.hitR : 0) : K.rest - e.t > 1.5 ? K.hitR : 0;
      if (rr) put(e.side - rr, e.side + rr);
    }
    let x = M.lo;
    for (;;) {
      // 左から順に: いまの場所 x より右で、いちばん左から始まる物を探す
      let k = -1;
      for (let i = 0; i < n; i++) if (WAY[i][1] > x && (k < 0 || WAY[i][0] < WAY[k][0])) k = i;
      if (k < 0) return M.hi - x >= 0.8;
      if (WAY[k][0] - x >= 0.8) return true;
      x = WAY[k][1];
    }
  }
  // 落ちてくる物を1つ足す。al, sd: 落ちる所 / late: 遅らせる秒 / wall: 落石が落ちてくる側(+1 右・−1 左。0 なら近い側)
  function add(kind, al, sd, tgt, late, wall) {
    const e = E.find((x) => !x.on);
    if (!e) return null;
    cnt("add_" + kind, null);
    const K = KD[kind], R = H.R(), rnd = H.rnd, q = C.riderPos(al, sd), qa = C.riderPos(al - 1.5, sd), qb = C.riderPos(al + 1.5, sd);
    Object.assign(e, { on: true, kind, K, st: 0, t: 0, t0: late || 0, T: K.warn + (late || 0), along: al, side: sd, x: q.x, y: q.y, z: q.z, tx: q.tx, tz: q.tz, tgt: tgt || null, blind: 0, done: 0, ph: rnd() * 6.283, sp: 2 + rnd() * 3, eAcc: 0, sAcc: 0, g: 0, vy0: 0, wall: 0, crum: false, puff: false });
    e.rv = kind === "meteor" ? 1.4 + rnd() * 0.3 : kind === "rock" ? 0.8 + rnd() * 0.25 : 0.42 + rnd() * 0.14; // 見た目の半径
    (e.k1 = 0.86 + rnd() * 0.3), (e.k2 = 0.82 + rnd() * 0.26);
    // 地面の向き(坂にそわせる): 前・上・右
    V1.set(q.tx, (qb.y - qa.y) / 3, q.tz).normalize();
    V3.set(-q.tz, 0, q.tx);
    V2.crossVectors(V3, V1);
    e.gq.setFromRotationMatrix(M4.makeBasis(V1, V2, V3));
    e.ax.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize();
    // 見落とし: 輪に気づかない選手を、落とすときに決める(強気な選手ほど、見落としやすい。車の見落としと同じ考え方)
    const miss = H.miss();
    for (let i = 0; i < R.length; i++) if (rnd() < miss * (0.6 + 0.8 * (R[i].aggr || 0.6))) e.blind |= 1 << i;
    if (kind === "meteor") {
      // 道の先(60m先)の空から、ななめに落ちてくる(道の上を通るので、道ばたの岩をつきぬけない。走っている人から、落ちてくる所が見える)
      const far = C.riderPos(Math.min(C.routeLen(), al + 60), sd), hx = far.x - q.x, hz = far.z - q.z, hl = Math.hypot(hx, hz) || 1;
      const az = (rnd() - 0.5) * 0.22, ca = Math.cos(az), sa = Math.sin(az), el = 0.5 + rnd() * 0.16, D0 = 150;
      const dx = (hx / hl) * ca - (hz / hl) * sa, dz = (hx / hl) * sa + (hz / hl) * ca;
      e.dir.set(dx * Math.cos(el), Math.sin(el), dz * Math.cos(el));
      e.ly = q.y + e.rv * 0.45;
      (e.sx = q.x + e.dir.x * D0), (e.sy = e.ly + e.dir.y * D0), (e.sz = q.z + e.dir.z * D0);
    } else if (kind === "rock") {
      // 谷の岩壁(道のまん中から 10〜12m 横・15〜23m 上)から、山なりに落ちる
      const w = (e.wall = wall || (sd > MID ? 1 : -1)), qs = C.riderPos(al + (rnd() - 0.5) * 3, MID + w * (10.2 + rnd() * 1.5)), h0 = 15 + rnd() * 8;
      e.ly = q.y + e.rv * 0.42;
      (e.sx = qs.x), (e.sy = e.ly + h0), (e.sz = qs.z), (e.vy0 = -1.5);
      e.g = (2 * (h0 + e.vy0 * K.warn)) / (K.warn * K.warn);
    } else {
      // 橋のわきの溶岩の海から、はね上がる(橋の面より 3〜5m 高く上がってから、橋の上へ落ちる)。レールをこえるころには、橋の面より上にいる
      const w = sd > MID ? 1 : -1, latP = Math.abs(sd - MID), Ds = Math.max(7, (5.2 - 0.45 * latP) / 0.55 + 0.8) + rnd() * 1.2;
      const qs = C.riderPos(al + (rnd() - 0.5) * 4, MID + w * Ds), y0 = (H.WR.lava || 0) - 0.3, A = 3.2 + rnd() * 2.2;
      e.ly = q.y + 0.12;
      e.g = 22;
      const t1 = Math.sqrt((2 * Math.max(1, e.ly + A - y0)) / e.g), t2 = Math.sqrt((2 * A) / e.g);
      (e.sx = qs.x), (e.sy = y0), (e.sz = qs.z), (e.vy0 = e.g * t1), (e.T = t1 + t2 + e.t0);
    }
    if (nearMe(q.x, q.z) < 140) {
      if (kind === "meteor") H.snd("meteor", clamp(1.3 - nearMe(q.x, q.z) / 110, 0.25, 1));
      else if (kind === "lava" && !late) H.snd("blub", clamp(1.1 - nearMe(q.x, q.z) / 90, 0.15, 0.8));
    }
    return e;
  }
  // 落ちてくる物の、いまの場所(t = 輪が出てからの秒。t0 秒たってから落ち始める)
  function posAt(e, t, out) {
    const tt = Math.max(0, t - e.t0), u = clamp(tt / (e.T - e.t0), 0, 1);
    if (e.kind === "meteor") return out.set(e.sx + (e.x - e.sx) * u, e.sy + (e.ly - e.sy) * u, e.sz + (e.z - e.sz) * u);
    return out.set(e.sx + (e.x - e.sx) * u, e.sy + e.vy0 * tt - 0.5 * e.g * tt * tt, e.sz + (e.z - e.sz) * u);
  }
  // 落ちた瞬間: 輪の中にいた人に当たる。隕石は、すぐ外の人を爆風で押す。そのあと、岩・溶岩だまりとして道に残る
  // quiet: 見た目だけ(自分がゴールしたあと。選手への当たり・爆風・見落としの決め直しはしない)
  function land(e, quiet) {
    const R = H.R(), M = R[0], K = e.K, miss = H.miss() * 0.25;
    (e.st = 1), (e.t = 0);
    if (quiet) return landFx(e);
    // 道に残った岩・溶岩だまりは、大きくて目立つ: ほとんど見落とさない(落ちてくる しるし の見落としの 1/4 で、決め直す)
    (e.blind0 = e.blind), (e.blind = 0);
    for (let i = 0; i < R.length; i++) if (H.rnd() < miss * (0.6 + 0.8 * (R[i].aggr || 0.6))) e.blind |= 1 << i;
    for (let i = 0; i < R.length; i++) {
      const r = R[i];
      if (H.out(r) || r.crash) continue;
      const ds = r.side - e.side, d = Math.hypot(r.along - e.along, ds);
      if (d < K.rad) {
        e.done |= 1 << i; // じかに当たった人は、同じ岩・溶岩だまりに、もう一度は当たらない
        note("hit", r, e);
        HT[i] = tSim;
        if (H.hit(r, e.kind)) cnt("hit_" + e.kind, r);
      } else if (d < K.blast && !(r.invT > 0) && !(r.towT > 0)) {
        const k = 1 - (d - K.rad) / (K.blast - K.rad);
        r.pushV += (ds >= 0 ? 1 : -1) * 2.0 * k;
        r.wobT = Math.max(r.wobT, 0.35 + 0.45 * k);
        H.mulV(r, 1 - 0.06 * k);
        cnt("blast", r);
        if (r === M && !blastTold) (blastTold = true), H.pop("爆風! 横へ押される", "#ff7a4a");
      }
    }
    landFx(e);
  }
  // 落ちた所の光・音・ゆれ
  function landFx(e) {
    const dM = nearMe(e.x, e.z);
    if (dM > 320) return;
    if (e.kind === "meteor") {
      fx("flash", e, 0.42), fx("shock", e, 0.75);
      boom(e);
      H.snd("impact", clamp(1.3 - dM / 120, 0.12, 1));
      H.shake(clamp(1.15 - dM / 38, 0, 0.95));
    } else if (e.kind === "rock") {
      thud(e);
      H.snd("thud", clamp(1.1 - dM / 70, 0.1, 0.9));
      H.shake(clamp(0.5 - dM / 30, 0, 0.4));
    } else {
      splat(e.x, e.y + 0.1, e.z, 34, 1);
      H.snd("splat", clamp(1.1 - dM / 60, 0.1, 0.9));
    }
  }
  // 溶岩だまりをふんだ: 少し遅れて、ふらつく。小さなダメージと 🔥あつい
  function scald(r) {
    const me = r === R0();
    cnt("scald", r);
    H.mulV(r, 0.93);
    r.wobT = Math.max(r.wobT, 0.45);
    H.burst(r, "fire");
    if (me) {
      H.burn(0.7), H.shake(0.3), H.snd("atsu");
      if (!pudTold) (pudTold = true), H.pop("溶岩だまり! あつい(冷えて黒くなれば、ふんでも平気)", "#ff9a3d");
    } else if (Math.abs(r.along - R0().along) < 60) H.snd("atsu", 0.35);
    H.dmg(r, 8, "magma");
    if (!r.crash) H.mark(r, "hot");
  }
  // ほかの選手の走る線(レースの plan から)。t = いま ねらっている横の位置。落ちてくる所・残った岩・熱い溶岩だまりに当たらない線を返す。
  // よける先の候補(いまの ねらい・いまの場所・あぶない所の両はし・道の両はし)を1つずつ調べて、当たらない中で、動きのいちばん少ない候補を選ぶ。
  // 「当たらない」= その物の横を通っている間(落ちてくる物は、落ちる瞬間の前後)ずっと、同じ側の外にいること。
  // (岩が横にならんでいても、間で迷わない。岩の横を通りながら、元の線へ戻ろうとして寄っていくこともない。通りすぎてから横切るのは、かまわない)
  // 落ちる前に通りすぎる物は、よけない。どの候補も当たるときは、ぎりぎりの すき間 をねらい、それも無理なら、いちばん浅く当たる方へ逃げる
  const DZ = []; // 使い回し: あぶない所 [横の位置, よける半径, ぎりぎりの半径, 横を通り始める秒, 通り終わる秒]
  // c へ向かってハンドルを切ったとき、tau 秒後にいる横の位置(レースの steer と同じ形: はじめは速さ vm、近づくと ゆっくり)
  const latAt = (s0, c, tau, vm) => {
    const D = Math.abs(c - s0), sg = c >= s0 ? 1 : -1, knee = vm / 2.6, tt = Math.max(0, tau - 0.12);
    if (D <= knee) return s0 + sg * D * (1 - Math.exp(-2.6 * tt));
    const t1 = (D - knee) / vm;
    return tt <= t1 ? s0 + sg * vm * tt : s0 + sg * (D - knee * Math.exp(-2.6 * (tt - t1)));
  };
  function dodge(r, t) {
    if (!on) return t;
    const bit = 1 << H.R().indexOf(r), v = Math.max(4, r.v), far = Math.max(30, v * 3.2);
    let n = 0;
    const zone = (side, rad, tight, ta, tb) => {
      const z = DZ[n] || (DZ[n] = [0, 0, 0, 0, 0]);
      n++;
      (z[0] = side), (z[1] = rad), (z[2] = tight), (z[3] = Math.max(0, ta)), (z[4] = Math.max(0, tb));
    };
    for (const e of E) {
      if (!e.on || e.blind & bit) continue;
      const d = e.along - r.along, K = e.K, ext = K.hitR + 0.3;
      if (d < -(Math.max(K.rad, K.hitR) + 0.5) || d > far) continue;
      const ta = (d - ext) / v - 0.12, tb = Math.max(0, (d + ext) / v) + 0.15; // 残った物の横を通る間
      if (e.st === 0) {
        // gap: 落ちる瞬間に、落ちる所まで あと何m か(負は、もう通りすぎている)。速さは変わるので、先の物ほど広めに見る
        const tl = e.T - e.t, gap = d - v * tl, slack = K.rad + 1.5 + 0.12 * v * tl;
        if (gap < slack && gap > -slack) zone(e.side, K.rad + 0.7, K.rad + 0.15, tl - 0.12, tl + 0.12); // 落ちる瞬間に近くにいる: 輪の外へ
        if (gap > -ext && (e.kind !== "lava" || ta - tl < K.hot)) zone(e.side, K.hitR + 0.55, K.hitR + 0.12, ta, tb); // 落ちたあとに着く: 残った岩・溶岩だまりをよける
      } else if (e.kind === "lava") {
        if (e.t + ta < K.hot) zone(e.side, K.hitR + 0.45, K.hitR + 0.1, ta, tb);
      } else if (e.t + ta * 0.8 < K.rest - 0.2) zone(e.side, K.hitR + 0.55, K.hitR + 0.12, ta, tb); // (着くころに消えている岩は、よけない)
    }
    if (!n) return t;
    const s0 = r.side, lo = r.lo, hi = r.hi, vm = 0.68 * (1.5 + Math.min(1.5, r.v * 0.12)) * ((r.bk && r.bk.steer) || 1);
    // その候補の「当たる重み」(0 なら当たらない)。近い物ほど重く、深く入るほど重い(横切るのが、いちばん重い)。ti: 1 = よける半径 / 2 = ぎりぎりの半径
    const hitW = (c, ti) => {
      let w = 0;
      for (let k = 0; k < n; k++) {
        const z = DZ[k], rad = z[ti], a = latAt(s0, c, z[3], vm) - z[0], b = latAt(s0, c, z[4], vm) - z[0], aa = Math.abs(a), ab = Math.abs(b);
        if (a * b > 0 && aa >= rad && ab >= rad) continue;
        w += 100 * (1 + 1 / (0.4 + z[3])) * (0.4 + 0.6 * (a * b > 0 ? clamp((rad - (aa + ab) / 2) / rad, 0, 1) : 1));
      }
      return w;
    };
    if (!hitW(t, 1)) return t;
    for (let ti = 1; ti <= 2; ti++) {
      const m = ti === 1 ? 0.3 : 0.1;
      let best = t, bc = 1e9;
      const tryC = (c) => {
        c = clamp(c, lo, hi);
        const cost = hitW(c, ti) + 0.22 * Math.abs(c - t) + 0.12 * Math.abs(c - s0);
        if (cost < bc) (bc = cost), (best = c);
      };
      tryC(t), tryC(s0), tryC(lo), tryC(hi);
      // あぶない所の はし(少し外)と、もっと外(はしを速いまま こえる: 間に合うかどうかの ぎりぎりのとき)
      for (let k = 0; k < n; k++) {
        const a = DZ[k][0] - DZ[k][ti], b = DZ[k][0] + DZ[k][ti];
        tryC(a - m), tryC(b + m), tryC(a - 1.2), tryC(b + 1.2);
      }
      if (bc < 25 || ti === 2) return best;
    }
    return t;
  }

  // ---------- 形を作る(はじめに1回) ----------
  function tex(w, h, draw) {
    const cv = document.createElement("canvas");
    (cv.width = w), (cv.height = h);
    draw(cv.getContext("2d"), w, h);
    const t = new T3.CanvasTexture(cv);
    (t.encoding = T3.sRGBEncoding), (t.anisotropy = 8);
    return t;
  }
  // 粒: 1つずつ、大きさ・色・うすさを変えられる点。カメラのすぐそばの粒は、大きくなりすぎないように止めて、うすくする
  function mkPts(n, map, add) {
    const THREE = T3, pos = new Float32Array(n * 3), col = new Float32Array(n * 4), size = new Float32Array(n);
    for (let i = 0; i < n; i++) pos[i * 3 + 1] = -1e5;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("aSize", new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.PointsMaterial({ size: 1, map, vertexColors: true, transparent: true, depthWrite: false, sizeAttenuation: true, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending, fog: !add });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace("void main() {", "attribute float aSize;\nvarying float vNearK;\nvoid main() {\n\tvNearK = 1.0;")
        .replace("gl_PointSize = size;", "gl_PointSize = size * aSize;")
        .replace("gl_PointSize *= ( scale / - mvPosition.z );", "gl_PointSize *= ( scale / max( - mvPosition.z, 3.0 ) );\n\t\tvNearK = smoothstep( 0.7, 2.4, - mvPosition.z );");
      sh.fragmentShader = sh.fragmentShader.replace("void main() {", "varying float vNearK;\nvoid main() {").replace("#include <color_fragment>", "#include <color_fragment>\n\tdiffuseColor.a *= vNearK;");
    };
    mat.customProgramCacheKey = () => "hzPts" + (add ? "A" : "N");
    const pts = new THREE.Points(geo, mat);
    (pts.frustumCulled = false), (pts.visible = false), (pts.renderOrder = add ? 6 : 5);
    H.root.add(pts);
    return { n, pos, col, size, pts, vel: new Float32Array(n * 3), life: new Float32Array(n), life0: new Float32Array(n), s0: new Float32Array(n), s1: new Float32Array(n), a0: new Float32Array(n), gv: new Float32Array(n), dr: new Float32Array(n), next: 0, alive: 0 };
  }
  // 粒を1つ出す。life 秒 / s0→s1 大きさm / r,g,b,a 色とうすさ / gv 重力 / dr 空気の抵抗
  function emit(S, x, y, z, vx, vy, vz, life, s0, s1, r, g, b, a, gv, dr) {
    const i = S.next;
    S.next = (i + 1) % S.n;
    (S.pos[i * 3] = x), (S.pos[i * 3 + 1] = y), (S.pos[i * 3 + 2] = z);
    (S.vel[i * 3] = vx), (S.vel[i * 3 + 1] = vy), (S.vel[i * 3 + 2] = vz);
    (S.life[i] = S.life0[i] = life), (S.s0[i] = s0), (S.s1[i] = s1), (S.a0[i] = a), (S.gv[i] = gv), (S.dr[i] = dr);
    (S.col[i * 4] = r), (S.col[i * 4 + 1] = g), (S.col[i * 4 + 2] = b), (S.col[i * 4 + 3] = 0);
    S.size[i] = s0;
    S.alive = S.n;
  }
  function stepPts(S, dt) {
    if (!S.alive) return void (S.pts.visible && (S.pts.visible = false));
    if (!S.pts.visible) S.pts.visible = true;
    if (dt <= 0) return;
    let al = 0;
    const P = S.pos, V = S.vel;
    for (let i = 0; i < S.n; i++) {
      if (S.life[i] <= 0) continue;
      if ((S.life[i] -= dt) <= 0) {
        (P[i * 3 + 1] = -1e5), (S.size[i] = 0), (S.col[i * 4 + 3] = 0);
        continue;
      }
      al++;
      const u = 1 - S.life[i] / S.life0[i], k = Math.max(0, 1 - dt * S.dr[i]);
      V[i * 3 + 1] -= S.gv[i] * dt;
      (V[i * 3] *= k), (V[i * 3 + 1] *= k), (V[i * 3 + 2] *= k);
      (P[i * 3] += V[i * 3] * dt), (P[i * 3 + 1] += V[i * 3 + 1] * dt), (P[i * 3 + 2] += V[i * 3 + 2] * dt);
      S.size[i] = S.s0[i] + (S.s1[i] - S.s0[i]) * u;
      S.col[i * 4 + 3] = S.a0[i] * Math.min(1, u * 9) * (1 - u) * (1 - u * 0.4);
    }
    S.alive = al;
    const a = S.pts.geometry.attributes;
    a.position.needsUpdate = a.color.needsUpdate = a.aSize.needsUpdate = true;
  }
  function build() {
    const THREE = T3, root = H.root, WHITE = new THREE.Color(1, 1, 1);
    const inst = (geo, mat, n, shadow) => {
      const m = new THREE.InstancedMesh(geo, mat, n);
      (m.count = 0), (m.visible = false), (m.frustumCulled = false), m.instanceMatrix.setUsage(THREE.DynamicDrawUsage), (m.castShadow = !!shadow);
      for (let i = 0; i < n; i++) m.setColorAt(i, WHITE);
      m.instanceColor.setUsage(THREE.DynamicDrawUsage);
      root.add(m);
      return m;
    };
    // 岩: コースの岩と同じ作り方・同じ岩はだ(js/world.js)
    const rockG = World.boulder(THREE), SKIN = World.rockSkin(THREE);
    // 岩の熱さ(1つずつ。0 = 冷たい岩、1 = 落ちてくる隕石): 熱い岩は、割れ目の筋が赤〜黄に光る(冷えると、暗い赤になる)
    const heat = new THREE.InstancedBufferAttribute(new Float32Array(MAXE), 1).setUsage(THREE.DynamicDrawUsage);
    rockG.setAttribute("aHeat", heat);
    const rockM = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.9, metalness: 0.02 });
    // 岩はだの絵は、岩といっしょに回る(岩の形の座標で、3方向から映す)
    rockM.onBeforeCompile = (sh) => {
      sh.uniforms.uRock = { value: SKIN.tex };
      sh.uniforms.uRockOn = SKIN.on;
      sh.vertexShader = sh.vertexShader
        .replace("void main() {", "attribute float aHeat;\nvarying float vHzHeat;\nvarying vec3 vHzObj;\nvarying vec3 vHzN;\nvarying mat3 vHzM;\nvoid main() {\n\tvHzHeat = aHeat;\n\tvHzObj = position;\n\tvHzN = normal;")
        .replace("#include <defaultnormal_vertex>", "#include <defaultnormal_vertex>\n\tvHzM = normalMatrix * mat3( normalize( instanceMatrix[ 0 ].xyz ), normalize( instanceMatrix[ 1 ].xyz ), normalize( instanceMatrix[ 2 ].xyz ) );");
      sh.fragmentShader = sh.fragmentShader
        .replace(
          "void main() {",
          `varying float vHzHeat; varying vec3 vHzObj; varying vec3 vHzN; varying mat3 vHzM; uniform sampler2D uRock; uniform float uRockOn;
          // 岩はだ: xyz = 傾き、w = くぼみ〜出っぱり
          vec4 hzTri( vec3 p, vec3 w ) {
            vec3 a = texture2D( uRock, p.zy ).xyz, b = texture2D( uRock, p.xz + 0.37 ).xyz, c = texture2D( uRock, p.xy + 0.71 ).xyz;
            a.xy = a.xy * 2.0 - 1.0; b.xy = b.xy * 2.0 - 1.0; c.xy = c.xy * 2.0 - 1.0;
            return vec4( w.x * vec3( 0.0, a.y, a.x ) + w.y * vec3( b.x, 0.0, b.y ) + w.z * vec3( c.x, c.y, 0.0 ), w.x * a.z + w.y * b.z + w.z * c.z );
          }
          void main() {`
        )
        .replace(
          "#include <map_fragment>",
          `vec3 hzN = normalize( vHzN ); float hzA = 0.6, hzB = 0.6;
          if ( uRockOn > 0.5 ) {
            vec3 w = pow( abs( hzN ), vec3( 5.0 ) ); w /= w.x + w.y + w.z;
            vec4 a = hzTri( vHzObj * 0.36, w ), b = hzTri( vHzObj * 1.5 + 0.2, w );
            vec3 g = a.xyz * 1.4 + b.xyz * 0.9;
            g -= hzN * dot( g, hzN );
            hzN = normalize( hzN - g ); hzA = a.w; hzB = b.w;
          }
          diffuseColor.rgb *= mix( 0.35, 1.5, hzA ) * mix( 0.6, 1.3, hzB );`
        )
        .replace("#include <normal_fragment_maps>", "normal = normalize( vHzM * hzN );")
        .replace(
          "#include <emissivemap_fragment>",
          `#include <emissivemap_fragment>
          if ( vHzHeat > 0.001 ) {
            // 熱い岩: 割れ目の奥は、赤〜黄に光る。くぼみは、ぼんやり赤い
            float ck = max( smoothstep( 0.3, 0.08, hzA ), 0.75 * smoothstep( 0.34, 0.1, hzB ) );
            totalEmissiveRadiance += ( mix( vec3( 2.2, 0.28, 0.02 ), vec3( 5.0, 2.0, 0.42 ), vHzHeat ) * ck * ck + vec3( 0.75, 0.1, 0.005 ) * vHzHeat * smoothstep( 0.85, 0.3, hzA * 0.6 + hzB * 0.4 ) ) * vHzHeat;
          }`
        );
    };
    rockM.customProgramCacheKey = () => "hzRock";
    const rocks = inst(rockG, rockM, MAXE, true);
    // 落ちる所の上に浮かぶ、下向きの矢印(4角すい)
    const arrow = inst(new THREE.ConeGeometry(0.4, 0.8, 4, 1).rotateX(Math.PI), new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }), MAXE);
    // 溶岩の玉(まるい玉を、飛ぶ向きへ少しのばす)
    const blobs = inst(new THREE.IcosahedronGeometry(1, 2), new THREE.MeshBasicMaterial({ color: 0xffffff }), NBL);
    // 道の面にはる絵: 落ちる所の輪・外からちぢむ輪・溶岩だまり・こげあと(割れ目の光)・広がる輪(爆風)
    const dec = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 };
    const flatG = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    const ringT = tex(512, 512, (c) => {
      c.translate(256, 256);
      const g = c.createRadialGradient(0, 0, 20, 0, 0, 250);
      g.addColorStop(0, "rgba(255,255,255,0.05)"), g.addColorStop(0.8, "rgba(255,255,255,0.2)"), g.addColorStop(0.93, "rgba(255,255,255,0.2)"), g.addColorStop(1, "rgba(255,255,255,0)");
      (c.fillStyle = g), c.beginPath(), c.arc(0, 0, 250, 0, 6.2832), c.fill();
      (c.strokeStyle = "#fff"), (c.lineWidth = 24), c.beginPath(), c.arc(0, 0, 230, 0, 6.2832), c.stroke();
      (c.lineWidth = 9), c.setLineDash([36, 24]), c.beginPath(), c.arc(0, 0, 150, 0, 6.2832), c.stroke(), c.setLineDash([]);
      c.fillStyle = "#fff";
      for (let k = 0; k < 4; k++) c.rotate(Math.PI / 2), c.beginPath(), c.moveTo(-34, -212), c.lineTo(34, -212), c.lineTo(0, -168), c.fill();
      c.beginPath(), c.arc(0, 0, 16, 0, 6.2832), c.fill();
    });
    const ring = inst(flatG, new THREE.MeshBasicMaterial(Object.assign({ map: ringT }, dec)), MAXE);
    const ring2 = inst(new THREE.RingGeometry(0.93, 1, 56).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial(Object.assign({ color: 0xffffff }, dec)), MAXE);
    const pudT = tex(256, 256, (c) => {
      // 不ぞろいな丸(いくつかの丸を重ねた形)。まん中は明るく、ふちは暗い。冷えた皮のすじ
      const r = () => vr();
      c.fillStyle = "#fff";
      c.beginPath(), c.arc(128, 128, 84, 0, 6.2832), c.fill();
      for (let k = 0; k < 9; k++) {
        const a = (k / 9) * 6.2832 + r() * 0.5, d = 62 + r() * 22;
        c.beginPath(), c.arc(128 + Math.cos(a) * d, 128 + Math.sin(a) * d, 24 + r() * 20, 0, 6.2832), c.fill();
      }
      c.globalCompositeOperation = "source-atop";
      const g = c.createRadialGradient(128, 128, 6, 128, 128, 126);
      g.addColorStop(0, "#ffffff"), g.addColorStop(0.35, "#ffd9a0"), g.addColorStop(0.72, "#ff9440"), g.addColorStop(1, "#8a2a08");
      (c.fillStyle = g), c.fillRect(0, 0, 256, 256);
      (c.strokeStyle = "rgba(70,14,2,0.55)"), (c.lineCap = "round");
      for (let k = 0; k < 9; k++) {
        let x = 128 + (r() - 0.5) * 150, y = 128 + (r() - 0.5) * 150;
        (c.lineWidth = 2 + r() * 4), c.beginPath(), c.moveTo(x, y);
        for (let j = 0; j < 4; j++) (x += (r() - 0.5) * 60), (y += (r() - 0.5) * 60), c.lineTo(x, y);
        c.stroke();
      }
      c.globalCompositeOperation = "source-over";
    });
    const puds = inst(flatG, new THREE.MeshBasicMaterial(Object.assign({ map: pudT }, dec)), NPD);
    const scT = tex(256, 256, (c) => {
      const r = () => vr();
      (c.fillStyle = "#000"), c.fillRect(0, 0, 256, 256);
      const g = c.createRadialGradient(128, 128, 0, 128, 128, 120);
      g.addColorStop(0, "rgba(255,190,110,0.85)"), g.addColorStop(0.3, "rgba(255,110,40,0.4)"), g.addColorStop(1, "rgba(255,60,10,0)");
      (c.fillStyle = g), c.fillRect(0, 0, 256, 256);
      c.lineCap = "round";
      for (let k = 0; k < 13; k++) {
        const a = (k / 13) * 6.2832 + r() * 0.3, n = 4 + Math.floor(r() * 3);
        let x = 128, y = 128, aa = a;
        for (let j = 0; j < n; j++) {
          const len = 14 + r() * 16, nx = x + Math.cos(aa) * len, ny = y + Math.sin(aa) * len, f = 1 - j / n;
          (c.strokeStyle = `rgba(255,${150 + Math.floor(80 * f)},${60 + Math.floor(90 * f)},${0.3 + 0.6 * f})`), (c.lineWidth = 1 + 4 * f);
          c.beginPath(), c.moveTo(x, y), c.lineTo(nx, ny), c.stroke();
          (x = nx), (y = ny), (aa += (r() - 0.5) * 0.9);
        }
      }
    });
    const scorch = inst(flatG, new THREE.MeshBasicMaterial(Object.assign({ map: scT, blending: THREE.AdditiveBlending }, dec)), 8);
    const shock = inst(new THREE.RingGeometry(0.7, 1, 56).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial(Object.assign({ color: 0xffffff, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }, dec)), 4);
    // たてに うすくなる色(下が明るく、上は消える)をつけた筒: 落ちる所の光の柱・火の尾
    const fadeY = (geo, pw) => {
      const p = geo.attributes.position, col = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = Math.pow(clamp(1 - p.getY(i), 0, 1), pw);
      geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
      return geo;
    };
    const addM = () => new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, fog: false });
    // 筒の左右のふち(見る向きに対して横を向いた所)ほど うすくする。前は ふちがくっきりして、光の柱が四角い板に見えていた
    const softM = () => {
      const m = addM();
      m.onBeforeCompile = (sh) => {
        sh.vertexShader = "varying vec3 vBn;\nvarying vec3 vBp;\n" + sh.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\n mat4 bm = viewMatrix * modelMatrix * instanceMatrix;\n vBn = (bm * vec4(position.x, 0.0, position.z, 0.0)).xyz;\n vBp = (bm * vec4(position, 1.0)).xyz;");
        sh.fragmentShader = "varying vec3 vBn;\nvarying vec3 vBp;\n" + sh.fragmentShader.replace("#include <color_fragment>", "#include <color_fragment>\n diffuseColor.rgb *= pow(abs(dot(normalize(vBn), normalize(vBp))), 2.0) * 1.5;");
      };
      m.customProgramCacheKey = () => "beam1";
      return m;
    };
    const beam = inst(fadeY(new THREE.CylinderGeometry(1, 1, 1, 28, 4, true).translate(0, 0.5, 0), 1.8), softM(), MAXE);
    const trail = inst(fadeY(new THREE.ConeGeometry(1, 1, 24, 6, true).translate(0, 0.5, 0), 1.5), softM(), NTR);
    // やわらかい光の玉(絵)。カメラの方を向く板にはって使う: 火の玉のまわりの光・落ちた瞬間の光
    const dotT = tex(128, 128, (c) => {
      // (ふちが見えないように、まん中から なめらかに消える。明るさを 1 より上にしても、丸い板に見えない)
      const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
      for (let k = 0; k <= 16; k++) g.addColorStop(k / 16, `rgba(255,255,255,${(Math.exp((-4.6 * k * k) / 256) * (1 - (k * k) / 256)).toFixed(4)})`);
      (c.fillStyle = g), c.fillRect(0, 0, 128, 128);
    });
    const sprites = [];
    for (let i = 0; i < NSP; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotT, color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
      (sp.visible = false), (sp.renderOrder = 7);
      root.add(sp);
      sprites.push(sp);
    }
    // 区間の入口の看板(左のレールの上): 黄色いひし形に、黒い絵。下に「〜注意」の板
    const signG = new THREE.PlaneGeometry(1.3, 1.72).rotateY(-Math.PI / 2).translate(0, 2.5, 0), poleG = new THREE.CylinderGeometry(0.045, 0.055, 3.1, 8).translate(0.05, 1.55, 0);
    const poleM = new THREE.MeshStandardMaterial({ color: 0x2a2f3a, roughness: 0.42, metalness: 0.75 }), signM = {};
    const signT = (kind, word) =>
      tex(260, 344, (c) => {
        c.save(), c.translate(130, 130), c.rotate(Math.PI / 4);
        (c.fillStyle = "#16181d"), c.fillRect(-88, -88, 176, 176);
        (c.fillStyle = "#ffd21a"), c.fillRect(-79, -79, 158, 158);
        c.restore(), c.save(), c.translate(130, 130);
        (c.fillStyle = "#16181d"), (c.strokeStyle = "#16181d"), (c.lineCap = "round"), (c.lineJoin = "round");
        if (kind === "meteor") {
          // 火の尾を引いて、右上から落ちてくる玉
          c.beginPath(), c.arc(-22, 24, 26, 0, 6.2832), c.fill();
          c.lineWidth = 9;
          for (const [dx, dy, len] of [[0, -16, 62], [14, -2, 50], [-12, -26, 44]]) c.beginPath(), c.moveTo(-6 + dx, 6 + dy), c.lineTo(-6 + dx + len * 0.74, 6 + dy - len * 0.68), c.stroke();
        } else if (kind === "rock") {
          // ななめの がけ から、角ばった岩が2つ落ちる
          c.beginPath(), c.moveTo(-70, -30), c.lineTo(-30, -58), c.lineTo(-30, 58), c.lineTo(-70, 58), c.fill();
          const rk = (x, y, s) => (c.beginPath(), c.moveTo(x - s, y + s * 0.3), c.lineTo(x - s * 0.4, y - s), c.lineTo(x + s * 0.7, y - s * 0.7), c.lineTo(x + s, y + s * 0.4), c.lineTo(x + s * 0.2, y + s), c.closePath(), c.fill());
          rk(12, -18, 17), rk(40, 26, 22);
          c.lineWidth = 6;
          c.beginPath(), c.moveTo(-8, -46), c.lineTo(4, -38), c.moveTo(18, -4), c.lineTo(28, 4), c.stroke();
        } else {
          // 波の上に、はね上がる玉と しずく
          c.lineWidth = 10;
          c.beginPath(), c.moveTo(-62, 44);
          for (let k = 0; k < 4; k++) c.quadraticCurveTo(-62 + k * 31 + 8, 30, -62 + k * 31 + 15.5, 44), c.quadraticCurveTo(-62 + k * 31 + 23, 58, -62 + (k + 1) * 31, 44);
          c.stroke();
          c.beginPath(), c.arc(0, -8, 22, 0, 6.2832), c.fill();
          c.beginPath(), c.arc(-34, -34, 9, 0, 6.2832), c.fill(), c.beginPath(), c.arc(32, -42, 7, 0, 6.2832), c.fill(), c.beginPath(), c.arc(6, -52, 6, 0, 6.2832), c.fill();
        }
        c.restore();
        (c.fillStyle = "#16181d"), c.fillRect(10, 262, 240, 78);
        (c.fillStyle = "#ffd21a"), c.fillRect(16, 268, 228, 66);
        (c.fillStyle = "#16181d"), (c.font = "900 46px system-ui, sans-serif"), (c.textAlign = "center"), (c.textBaseline = "middle");
        c.fillText(word, 130, 303);
      });
    for (const z of Z) {
      if (z.quiet) continue;
      if (!signM[z.kind]) signM[z.kind] = new THREE.MeshStandardMaterial({ map: signT(z.kind, { meteor: "隕石注意", rock: "落石注意", lava: "溶岩注意" }[z.kind]), roughness: 0.5, emissive: 0xffffff, emissiveIntensity: 0.32, side: THREE.DoubleSide, alphaTest: 0.5 });
      signM[z.kind].emissiveMap = signM[z.kind].map;
      const q = C.riderPos(Math.max(2, z.a0 - 16), -1.72), g = new THREE.Group();
      g.add(new THREE.Mesh(signG, signM[z.kind]), new THREE.Mesh(poleG, poleM));
      g.position.set(q.x, q.y - 0.07, q.z);
      g.rotation.y = -Math.atan2(q.tz, q.tx);
      g.traverse((o) => o.isMesh && (o.castShadow = true));
      root.add(g);
    }
    G = { rocks, heat, arrow, blobs, ring, ring2, puds, scorch, shock, beam, trail, sprites, pa: mkPts(900, dotT, true), pn: mkPts(420, dotT, false) };
  }

  // ---------- 粒の出し方 ----------
  // 隕石が落ちた: 火花・岩のかけら・土けむり
  function boom(e) {
    const A = G.pa, N = G.pn, x = e.x, y = e.y + 0.3, z = e.z;
    for (let k = 0; k < 80; k++) {
      const a = vr() * 6.283, sp = 4 + vr() * 13, up = 4 + vr() * 13, c = vr();
      emit(A, x, y, z, Math.cos(a) * sp, up, Math.sin(a) * sp, 0.6 + vr() * 0.8, 0.34, 0.08, 3.2, 0.7 + c * 1.6, 0.1 + c * 0.5, 1, 16, 0.6);
    }
    for (let k = 0; k < 30; k++) {
      const a = vr() * 6.283, sp = 3 + vr() * 9, v = 0.03 + vr() * 0.05;
      emit(N, x, y, z, Math.cos(a) * sp, 5 + vr() * 9, Math.sin(a) * sp, 0.9 + vr() * 0.8, 0.26 + vr() * 0.2, 0.2, v * 1.3, v, v * 0.9, 1, 18, 0.3);
    }
    for (let k = 0; k < 18; k++) {
      const a = vr() * 6.283, sp = 1.5 + vr() * 5, v = 0.07 + vr() * 0.06;
      emit(N, x + Math.cos(a) * 0.8, y + vr() * 0.8, z + Math.sin(a) * 0.8, Math.cos(a) * sp, 1.2 + vr() * 2.8, Math.sin(a) * sp, 1.8 + vr() * 1.6, 2.0, 6.0 + vr() * 2.5, v * 1.5, v * 1.05, v * 0.9, 0.5, -0.4, 1.4);
    }
  }
  // 落石が道に落ちた: 土けむりと、かけら
  function thud(e) {
    const N = G.pn, x = e.x, y = e.y + 0.15, z = e.z;
    for (let k = 0; k < 10; k++) {
      const a = vr() * 6.283, sp = 1.5 + vr() * 3.5, v = 0.08 + vr() * 0.06;
      emit(N, x, y, z, Math.cos(a) * sp, 0.6 + vr() * 1.6, Math.sin(a) * sp, 1.0 + vr() * 0.9, 0.9, 2.8 + vr(), v * 1.3, v * 1.1, v, 0.5, -0.2, 1.6);
    }
    chips(x, y, z, e.rv * 0.6, false);
  }
  // 岩が砕けた・くずれた: かけら(熱い岩なら火花も)と土けむり
  function chips(x, y, z, rv, hot) {
    const N = G.pn, A = G.pa, n = Math.round(14 + rv * 16);
    for (let k = 0; k < n; k++) {
      const a = vr() * 6.283, sp = 1.5 + vr() * 6, v = 0.05 + vr() * 0.07;
      emit(N, x + Math.cos(a) * rv * 0.4, y + (vr() - 0.3) * rv, z + Math.sin(a) * rv * 0.4, Math.cos(a) * sp, 2 + vr() * 6, Math.sin(a) * sp, 0.7 + vr() * 0.7, 0.2 + vr() * 0.22 * rv, 0.16, v * 1.3, v * 1.05, v, 1, 17, 0.3);
    }
    for (let k = 0; k < 6; k++) {
      const a = vr() * 6.283, v = 0.08 + vr() * 0.06;
      emit(N, x, y, z, Math.cos(a) * 2, 0.8 + vr() * 1.5, Math.sin(a) * 2, 1.1 + vr() * 0.7, 1.0, 3.0 * rv + 1, v * 1.4, v * 1.1, v, 0.45, -0.2, 1.5);
    }
    if (hot)
      for (let k = 0; k < 26; k++) {
        const a = vr() * 6.283, sp = 2 + vr() * 7, c = vr();
        emit(A, x, y, z, Math.cos(a) * sp, 2 + vr() * 7, Math.sin(a) * sp, 0.4 + vr() * 0.6, 0.24, 0.06, 3, 0.7 + c * 1.3, 0.1 + c * 0.4, 1, 15, 0.6);
      }
  }
  // 溶岩が はねた: しずくが、低く広がる
  function splat(x, y, z, n, k) {
    const A = G.pa;
    for (let i = 0; i < n; i++) {
      const a = vr() * 6.283, sp = (1.5 + vr() * 5.5) * k, c = vr();
      emit(A, x, y, z, Math.cos(a) * sp, (1.5 + vr() * 5) * k, Math.sin(a) * sp, 0.45 + vr() * 0.6, 0.3 * k, 0.07, 3.2, 0.75 + c * 0.9, 0.06 + c * 0.2, 1, 15, 0.5);
    }
  }
  function fx(k, e, T) {
    const f = fxs.find((x) => !x.on);
    if (!f) return;
    Object.assign(f, { on: true, k, x: e.x, y: e.y, z: e.z, t: 0, T });
    f.q.copy(e.gq);
  }

  // ---------- 毎コマの絵(レースの frame から。fr = 進める秒。止まっている間は 0) ----------
  const put = (im, i, x, y, z, q, sx, sy, sz) => (V1.set(x, y, z), S1.set(sx, sy, sz), M4.compose(V1, q, S1), im.setMatrixAt(i, M4));
  const tint = (im, i, r, g, b) => im.setColorAt(i, CL.setRGB(r, g, b));
  function frame(s, fr) {
    if (!on || !G) return;
    const M = H.R()[0], cp = C.camera.position;
    tNow += fr;
    let nR = 0, nB = 0, nW = 0, nW2 = 0, nBm = 0, nA = 0, nP = 0, nS = 0, nT = 0, nSh = 0, nSp = 0;
    // 岩を1つ描く。cr,cg,cb: 色 / ht: 熱さ(0〜1。割れ目の筋の光)
    const rock = (x, y, z, q, sx, sy, sz, cr, cg, cb, ht) => (put(G.rocks, nR, x, y, z, q, sx, sy, sz), tint(G.rocks, nR, cr, cg, cb), (G.heat.array[nR++] = ht));
    const spr = (x, y, z, size, r, g, b) => {
      if (nSp >= NSP) return;
      const sp = G.sprites[nSp++];
      sp.position.set(x, y, z), sp.scale.set(size, size, 1), sp.material.color.setRGB(r, g, b);
      if (!sp.visible) sp.visible = true;
    };
    const tr = (x, y, z, q, rad, len, r, g, b) => nT < NTR && (put(G.trail, nT, x, y, z, q, rad, len, rad), tint(G.trail, nT++, r, g, b));
    for (const e of E) {
      if (!e.on) continue;
      const d = e.along - s.along;
      if (d < -110 || d > 460) continue;
      const K = e.K, col = RING[e.kind], close = d > -70 && d < 300, fl = 0.9 + 0.1 * Math.sin(tNow * 31 + e.ph);
      if (e.st === 0) {
        const u = e.t / e.T, a = Math.min(1, e.t * 5);
        // 落ちる所の しるし: 輪(ゆっくり回る。落ちる直前は、速く点滅)・外からちぢんでくる輪・光の柱
        const bl = (0.62 + 0.38 * (Math.sin(tNow * (9 + 24 * u * u)) > 0 ? 1 : 0)) * a;
        QY.setFromAxisAngle(UP, tNow * 0.9 + e.ph), Q1.copy(e.gq).multiply(QY);
        put(G.ring, nW, e.x, e.y + 0.035, e.z, Q1, K.rad, 1, K.rad), tint(G.ring, nW++, col[0] * bl, col[1] * bl, col[2] * bl);
        const k2 = K.rad * (1 + 1.7 * (1 - u)), c2 = a * (0.45 + 0.55 * u);
        put(G.ring2, nW2, e.x, e.y + 0.045, e.z, e.gq, k2, 1, k2), tint(G.ring2, nW2++, col[0] * c2, col[1] * c2, col[2] * c2);
        put(G.beam, nBm, e.x, e.y, e.z, QI, K.rad * 0.8, 7 + 4 * u, K.rad * 0.8), tint(G.beam, nBm++, col[0] * BEAM[e.kind] * bl, col[1] * BEAM[e.kind] * bl, col[2] * BEAM[e.kind] * bl);
        // 下向きの矢印: 輪の上で、回りながら上下にゆれる(落ちる直前は、消える)
        if (u < 0.86) {
          const ak = Math.min(1, (0.86 - u) * 10) * a * 0.75;
          QY.setFromAxisAngle(UP, tNow * 2.6 + e.ph);
          put(G.arrow, nA, e.x, e.y + 2.35 + 0.2 * Math.sin(tNow * 6 + e.ph), e.z, QY, 1, 1, 1), tint(G.arrow, nA++, col[0] * ak, col[1] * ak, col[2] * ak);
        }
        if (e.t < e.t0) continue;
        posAt(e, e.t, P0);
        if (e.kind === "meteor") {
          // 火の玉: 回る岩・光る面・まわりの光・火の尾(外と芯)
          Q1.setFromAxisAngle(e.ax, e.ph + e.t * e.sp);
          rock(P0.x, P0.y, P0.z, Q1, e.rv * e.k1, e.rv * e.k2, e.rv, 0.1, 0.07, 0.06, fl);
          spr(P0.x, P0.y, P0.z, e.rv * 8 * fl, 1.7, 0.62, 0.16);
          Q1.setFromUnitVectors(UP, e.dir);
          const len = 34 * Math.min(1, e.t / 0.45) * (0.92 + 0.08 * Math.sin(tNow * 23 + e.ph));
          tr(P0.x, P0.y, P0.z, Q1, e.rv * 1.3, len, 2.0 * fl, 0.5 * fl, 0.07 * fl);
          tr(P0.x, P0.y, P0.z, Q1, e.rv * 0.72, len * 0.55, 3.2, 1.9, 0.7);
          if (fr > 0 && close) {
            // 尾から こぼれる火の粉と、黒いけむり
            e.eAcc += fr * 110;
            while (e.eAcc >= 1) {
              e.eAcc -= 1;
              const k = vr() * 3, c = vr();
              emit(G.pa, P0.x + e.dir.x * k + (vr() - 0.5) * e.rv, P0.y + e.dir.y * k + (vr() - 0.5) * e.rv, P0.z + e.dir.z * k + (vr() - 0.5) * e.rv, (vr() - 0.5) * 5 + e.dir.x * 6, (vr() - 0.5) * 5 + e.dir.y * 6, (vr() - 0.5) * 5 + e.dir.z * 6, 0.35 + vr() * 0.5, 0.42, 0.08, 3, 0.7 + c * 1.2, 0.1 + c * 0.35, 1, 6, 0.8);
            }
            e.sAcc += fr * 26;
            while (e.sAcc >= 1) {
              e.sAcc -= 1;
              const k = 2 + vr() * 5, v = 0.035 + vr() * 0.03;
              emit(G.pn, P0.x + e.dir.x * k, P0.y + e.dir.y * k, P0.z + e.dir.z * k, (vr() - 0.5) * 2, (vr() - 0.5) * 2, (vr() - 0.5) * 2, 0.9 + vr() * 0.6, 1.6, 4.6, v * 1.6, v * 1.05, v * 0.9, 0.34, -0.3, 0.9);
            }
          }
        } else if (e.kind === "rock") {
          if (!e.puff) {
            // 岩壁から くずれ落ちる瞬間: 壁に土けむりと、こぼれる小石
            e.puff = true;
            if (close) {
              for (let k = 0; k < 9; k++) {
                const v = 0.1 + vr() * 0.06;
                emit(G.pn, e.sx + (vr() - 0.5) * 1.6, e.sy + (vr() - 0.5) * 1.6, e.sz + (vr() - 0.5) * 1.6, (vr() - 0.5) * 2.4, -0.4 + vr() * 1.6, (vr() - 0.5) * 2.4, 1.3 + vr() * 0.9, 1.3, 4.2 + vr() * 1.6, v * 1.3, v * 1.1, v, 0.42, -0.15, 1.1);
              }
              for (let k = 0; k < 10; k++) {
                const v = 0.05 + vr() * 0.05;
                emit(G.pn, e.sx + (vr() - 0.5) * 1.2, e.sy + (vr() - 0.5) * 1.2, e.sz + (vr() - 0.5) * 1.2, (vr() - 0.5) * 3, vr() * 2, (vr() - 0.5) * 3, 1.1 + vr() * 0.7, 0.2 + vr() * 0.16, 0.14, v * 1.3, v * 1.05, v, 1, 17, 0.3);
              }
            }
          }
          Q1.setFromAxisAngle(e.ax, e.ph + e.t * e.sp * 1.6);
          rock(P0.x, P0.y, P0.z, Q1, e.rv * e.k1, e.rv * e.k2, e.rv, ROCK[0], ROCK[1], ROCK[2], 0);
          if (fr > 0 && close && (e.eAcc += fr * 22) >= 1) {
            e.eAcc -= 1;
            const v = 0.09 + vr() * 0.05;
            emit(G.pn, P0.x, P0.y + e.rv * 0.4, P0.z, (vr() - 0.5) * 1.2, 0.5 + vr(), (vr() - 0.5) * 1.2, 0.6 + vr() * 0.4, 0.5, 1.5, v * 1.3, v * 1.1, v, 0.35, -0.2, 1.2);
          }
        } else {
          // 溶岩の玉: 飛ぶ向きへ少しのびる。まわりの光と、こぼれる しずく
          const tt = e.t - e.t0, Tf = e.T - e.t0;
          V2.set((e.x - e.sx) / Tf, e.vy0 - e.g * tt, (e.z - e.sz) / Tf);
          const sp = V2.length() || 1, st = 1 + Math.min(0.5, sp * 0.03);
          Q1.setFromUnitVectors(UP, V2.divideScalar(sp));
          if (nB < NBL) put(G.blobs, nB, P0.x, P0.y, P0.z, Q1, e.rv / Math.sqrt(st), e.rv * st, e.rv / Math.sqrt(st)), tint(G.blobs, nB++, 3.6 * fl, 1.2 * fl, 0.14 * fl);
          spr(P0.x, P0.y, P0.z, e.rv * 6, 1.0, 0.32, 0.05);
          if (fr > 0 && close && (e.eAcc += fr * 46) >= 1) {
            e.eAcc -= 1;
            const c = vr();
            emit(G.pa, P0.x + (vr() - 0.5) * e.rv, P0.y + (vr() - 0.5) * e.rv, P0.z + (vr() - 0.5) * e.rv, (vr() - 0.5) * 1.5, vr() * 1.5, (vr() - 0.5) * 1.5, 0.4 + vr() * 0.5, 0.26, 0.06, 3.2, 0.75 + c * 0.9, 0.06 + c * 0.2, 1, 12, 0.4);
          }
        }
        continue;
      }
      // ---- 道に残っている ----
      const left = K.rest - e.t;
      if (e.kind === "lava") {
        // 溶岩だまり: 落ちた瞬間に広がる。熱い間は明るく、ゆっくり明るさがゆれる。冷えると、黒い皮になって ちぢんで消える
        const heat = 1 - clamp((e.t - (K.hot - 1.3)) / 1.3, 0, 1), sc = K.hitR * 1.08 * Math.min(1, 0.3 + e.t * 5) * Math.min(1, left / 0.7), pul = 0.86 + 0.14 * Math.sin(tNow * 3.1 + e.ph);
        QY.setFromAxisAngle(UP, e.ph), Q1.copy(e.gq).multiply(QY);
        if (nP < NPD) put(G.puds, nP, e.x, e.y + 0.03, e.z, Q1, sc, 1, sc), tint(G.puds, nP++, 0.07 + 2.7 * heat * pul, 0.035 + 0.8 * heat * pul, 0.03 + 0.07 * heat);
        if (heat > 0.05) {
          spr(e.x, e.y + 0.3, e.z, 4.4, 0.75 * heat, 0.22 * heat, 0.03 * heat);
          // 炎: 溶岩だまりの上で、ゆれる(遠くから見ても、熱い所が分かる)。冷えるにつれて、小さくなる
          if (close)
            for (let k = 0; k < 5; k++) {
              const an = e.ph + k * 1.2566, fk = 0.7 + 0.3 * Math.sin(tNow * (10 + k * 2.9) + e.ph * (k + 1)), rr = k ? sc * 0.46 : 0, fh = (0.5 + 0.5 * fk) * heat * (k ? 0.62 + 0.12 * (k % 3) : 1.3);
              tr(e.x + Math.cos(an) * rr, e.y + 0.03, e.z + Math.sin(an) * rr, QI, sc * (k ? 0.2 : 0.3) * (0.85 + 0.15 * fk), fh, 1.6 * heat, 0.5 * heat * fk, 0.06 * heat);
            }
          if (fr > 0 && close && (e.eAcc += fr * 7) >= 1) {
            // ぷつぷつと はぜる しずく
            e.eAcc -= 1;
            const a = vr() * 6.283, rr = vr() * K.hitR * 0.8, c = vr();
            emit(G.pa, e.x + Math.cos(a) * rr, e.y + 0.08, e.z + Math.sin(a) * rr, (vr() - 0.5) * 0.8, 1.2 + vr() * 1.6, (vr() - 0.5) * 0.8, 0.35 + vr() * 0.3, 0.2, 0.05, 3, 0.8 + c * 0.7, 0.08 + c * 0.15, heat, 9, 0.3);
          }
        }
        continue;
      }
      // 残った岩: 落ちた直後は、はずんで しずむ。消える前の 0.5秒 で、くずれる。カメラのすぐそばでは、小さくする(画面をふさがない)
      if (left < 0.5 && !e.crum) {
        e.crum = true;
        if (close) chips(e.x, e.y + e.rv * 0.4, e.z, e.rv * 0.8, false);
      }
      const met = e.kind === "meteor", cy = met || e.t >= 0.42 ? e.ly : e.ly + Math.abs(Math.sin((e.t / 0.42) * Math.PI)) * 0.5 * (1 - e.t / 0.42);
      const cd = Math.hypot(e.x - cp.x, cy - cp.y, e.z - cp.z), nk = clamp((cd - e.rv * 1.1) / 1.0, 0, 1), sc = e.rv * Math.min(1, left / 0.5) * (0.25 + 0.75 * nk);
      Q1.setFromAxisAngle(e.ax, e.ph + e.T * e.sp * (met ? 1 : 1.6));
      // 隕石は、冷えていく(割れ目の筋の光が、だんだん暗い赤になる)
      const heat = met ? 0.1 + 0.9 * Math.exp(-e.t / 2.4) : 0, hf = heat * (0.92 + 0.08 * Math.sin(tNow * 5 + e.ph));
      if (nk > 0.02) {
        const sq = e.t < 0.2 ? 1 - 0.18 * Math.sin((e.t / 0.2) * Math.PI) : 1;
        rock(e.x, cy, e.z, Q1, sc * e.k1, sc * e.k2 * sq, sc, met ? 0.1 : ROCK[0], met ? 0.07 : ROCK[1], met ? 0.06 : ROCK[2], hf);
      }
      // 残っている しるし(うすい輪)
      const mk = 0.3 * Math.min(1, left / 0.5) * (0.8 + 0.2 * Math.sin(tNow * 4 + e.ph));
      put(G.ring2, nW2, e.x, e.y + 0.04, e.z, e.gq, K.hitR * 1.12, 1, K.hitR * 1.12), tint(G.ring2, nW2++, col[0] * mk, col[1] * mk, col[2] * mk);
      if (!met) continue;
      // 隕石: まわりの光・こげあと・うすいけむり。落ちた直後は、火の尾がまだ残る
      if (heat > 0.25) spr(e.x, cy + 0.2, e.z, e.rv * 6, 1.1 * heat * heat, 0.32 * heat * heat, 0.06 * heat * heat);
      const sk = Math.min(1, left / 1.2) * (0.35 + 0.65 * heat);
      QY.setFromAxisAngle(UP, e.ph), Q1.copy(e.gq).multiply(QY);
      if (nS < 8) put(G.scorch, nS, e.x, e.y + 0.03, e.z, Q1, 3.8, 1, 3.8), tint(G.scorch, nS++, 1.6 * sk, 1.2 * sk, 1.0 * sk);
      if (e.t < 0.3) {
        const k = 1 - e.t / 0.3;
        Q1.setFromUnitVectors(UP, e.dir);
        tr(e.x, cy, e.z, Q1, e.rv * 1.3 * k, 34 * k, 2.0 * k, 0.5 * k, 0.07 * k);
      }
      if (fr > 0 && close && heat > 0.2 && (e.sAcc += fr * 5) >= 1) {
        e.sAcc -= 1;
        const v = 0.05 + vr() * 0.04;
        emit(G.pn, e.x + (vr() - 0.5) * e.rv, cy + e.rv * 0.7, e.z + (vr() - 0.5) * e.rv, (vr() - 0.5) * 0.5, 1.1 + vr() * 0.9, (vr() - 0.5) * 0.5, 1.5 + vr(), 0.9, 2.6, v * 1.5, v * 1.1, v, 0.3 * heat, -0.3, 0.6);
      }
    }
    // 落ちた瞬間の光(大きくなって消える)と、道の上を広がる輪
    for (const f of fxs) {
      if (!f.on) continue;
      if ((f.t += fr) >= f.T) {
        f.on = false;
        continue;
      }
      const u = f.t / f.T;
      if (f.k === "flash") {
        // まぶしい芯と、広がる うすい光
        const c = (1 - u) * (1 - u);
        spr(f.x, f.y + 1.1, f.z, 5 + 9 * Math.sqrt(u), 7 * c, 4.6 * c, 2.4 * c);
        spr(f.x, f.y + 1.1, f.z, 16 + 30 * Math.sqrt(u), 0.8 * c, 0.42 * c, 0.16 * c);
      } else if (nSh < 4) {
        const k = 1.2 + 9.5 * (1 - (1 - u) * (1 - u)), c = (1 - u) * (1 - u);
        put(G.shock, nSh, f.x, f.y + 0.06, f.z, f.q, k, 1, k), tint(G.shock, nSh++, 3.2 * c, 1.3 * c, 0.4 * c);
      }
    }
    // ---- 飾り(当たらない) ----
    // 流れ星: 隕石の区間とその手前で、先の空を ななめに流れて、空の上で消える
    let zs = null, zl = null;
    for (const z of Z) {
      if (z.kind === "meteor" && M.along > z.a0 - 160 && M.along < z.a1 + 40) zs = z;
      if (z.kind === "lava" && M.along > z.a0 - 150 && M.along < z.a1 - 10) zl = z;
    }
    if (fr > 0 && zs && (skyT -= fr) <= 0) {
      skyT = 0.45 + vr() * 1.1;
      const k = sky.find((x) => !x.on);
      if (k) {
        const q = C.riderPos(Math.min(C.routeLen(), M.along + 70 + vr() * 260), MID), off = (vr() - 0.5) * 300, az = vr() * 6.283;
        k.d.set(Math.cos(az) * 0.82, -0.3 - vr() * 0.35, Math.sin(az) * 0.82).normalize();
        Object.assign(k, { on: true, t: 0, T: 0.8 + vr() * 0.7, x: q.x - q.tz * off, y: q.y + 85 + vr() * 90, z: q.z + q.tx * off, v: 90 + vr() * 70, len: 28 + vr() * 26 });
        V2.copy(k.d).negate(), k.q.setFromUnitVectors(UP, V2);
      }
    }
    for (const k of sky) {
      if (!k.on) continue;
      if ((k.t += fr) >= k.T) {
        k.on = false;
        continue;
      }
      const u = k.t / k.T, w = Math.sin(Math.PI * u), x = k.x + k.d.x * k.v * k.t, y = k.y + k.d.y * k.v * k.t, z = k.z + k.d.z * k.v * k.t;
      tr(x, y, z, k.q, 0.9, k.len * (0.4 + 0.6 * w), 2.4 * w, 0.8 * w, 0.16 * w);
      tr(x, y, z, k.q, 0.45, k.len * 0.4, 3 * w, 2 * w, 0.9 * w);
    }
    // 橋のわきで はねる溶岩: 溶岩の海から上がって、また落ちる
    if (fr > 0 && zl && (fountT -= fr) <= 0) {
      fountT = 0.3 + vr() * 0.7;
      const k = fount.find((x) => !x.on), al = M.along + 12 + vr() * 170;
      if (k && al > zl.a0 - 10 && al < zl.a1 + 10) {
        const w = vr() < 0.5 ? 1 : -1, q = C.riderPos(al, MID + w * (7 + vr() * 10)), dk = C.riderPos(al, MID).y, y0 = (H.WR.lava || 0) - 0.3, g = 22;
        const top = dk + 1 + vr() * 6.5, tu = Math.sqrt((2 * Math.max(1, top - y0)) / g);
        Object.assign(k, { on: true, t: 0, T: tu * 2, x: q.x, y: y0, z: q.z, vx: (vr() - 0.5) * 2.4, vz: (vr() - 0.5) * 2.4, vy: g * tu, g, rv: 0.34 + vr() * 0.3, acc: 0, ph: vr() * 6.283 });
      }
    }
    for (const k of fount) {
      if (!k.on) continue;
      if ((k.t += fr) >= k.T) {
        k.on = false;
        continue;
      }
      const x = k.x + k.vx * k.t, y = k.y + k.vy * k.t - 0.5 * k.g * k.t * k.t, z = k.z + k.vz * k.t, fl = 0.9 + 0.1 * Math.sin(tNow * 29 + k.ph);
      V2.set(k.vx, k.vy - k.g * k.t, k.vz);
      const sp = V2.length() || 1, st = 1 + Math.min(0.5, sp * 0.03);
      Q1.setFromUnitVectors(UP, V2.divideScalar(sp));
      if (nB < NBL) put(G.blobs, nB, x, y, z, Q1, k.rv / Math.sqrt(st), k.rv * st, k.rv / Math.sqrt(st)), tint(G.blobs, nB++, 3.4 * fl, 1.1 * fl, 0.13 * fl);
      spr(x, y, z, k.rv * 6, 0.9, 0.28, 0.045);
      if (fr > 0 && (k.acc += fr * 30) >= 1) {
        k.acc -= 1;
        const c = vr();
        emit(G.pa, x + (vr() - 0.5) * k.rv, y + (vr() - 0.5) * k.rv, z + (vr() - 0.5) * k.rv, (vr() - 0.5) * 1.4, vr() * 1.4, (vr() - 0.5) * 1.4, 0.4 + vr() * 0.5, 0.24, 0.06, 3.2, 0.75 + c * 0.9, 0.06 + c * 0.2, 1, 12, 0.4);
      }
    }
    // まとめて描く物の数を決める(1つもなければ、描かない)
    const set = (im, n, colr) => {
      im.count = n;
      if (im.visible !== n > 0) im.visible = n > 0;
      if (!n) return;
      im.instanceMatrix.needsUpdate = true;
      if (colr !== false) im.instanceColor.needsUpdate = true;
    };
    set(G.rocks, nR), nR && (G.heat.needsUpdate = true), set(G.arrow, nA), set(G.blobs, nB), set(G.ring, nW), set(G.ring2, nW2), set(G.beam, nBm), set(G.puds, nP), set(G.scorch, nS), set(G.trail, nT), set(G.shock, nSh);
    for (let i = nSp; i < NSP; i++) if (G.sprites[i].visible) G.sprites[i].visible = false;
    stepPts(G.pa, fr), stepPts(G.pn, fr);
  }

  return {
    start,
    stop,
    step,
    coast,
    dodge,
    frame,
    on: () => on,
    // 試験・開発用: いまの状態 / 自動で落とすのを止める / その場所に落とす
    _st: () => ({ on, Z, E, TH, sky, fount, fxs, G, KD, stat }),
    _auto: (v) => (auto = !!v),
    _add: (kind, al, sd, late) => (on && KD[kind] ? add(kind, al, sd, null, late || 0, 0) : null),
  };
})();
