// 本物の街とマグマの谷の道を、C++ の芯(kart/src/open.cpp)へ渡す点の列にする。1つの点 = 10個の数:
//   x y z 半分の幅 左の余白 右の余白 横の傾き(右へ1mで上がる高さ) 印 路面 予備
// 点の番号 i は、スタートからの道のり i(m)。道の幅や高さのデータは走りながら届くので、変わった所だけを作り直す(dirty → step)
(() => {
  const KT = (window.KT = window.KT || {});
  const F = 10, GAP = 8, KEEP = 128, WALK = 256, LIFT = 0.068, EDGE = 0.12, MAXW = 17, FILL = 45, WR = 30;
  // 道の種類(js/city.js の Roads.kindAt)ごとの、地面から面までの高さ: 歩道は 17cm、島は 20cm、車道は 6.8cm 上
  KT.lift = (k) => (k === 2 ? 0.172 : k === 3 ? 0.202 : LIFT);
  KT.Road = class {
    // C: { len, lane(al, off, wide), at(al), H(x, z), edge(al) → {L, R} か null, kindAt(x, z), keep: () => [[a0, a1], …], gaps: [[a0, a1], …], magma }
    constructor(C) {
      (this.C = C), (this.n = Math.max(30, Math.floor(C.len) + 1)), (this.w = new Map()), (this.o = new Map()), (this.f = new Map()), (this.wl = new Map()), (this.i0 = 0), (this.i1 = this.n - 1), (this.kp = []);
      (this.of = new Float32Array(this.n)), (this.lm = new Float32Array(this.n * 2).fill(NaN)); // 点ごとの、帯のまん中・走れる左右の端(地図の線から左へ何m)
    }
    // もとの道の端(地図の線から左へ何m。4mごと)。測れていない所は null
    raw(k) {
      let v = this.w.get(k);
      if (v === undefined) this.w.set(k, (v = k < 0 || k * 4 > this.C.len ? null : this.C.edge(k * 4)));
      return v;
    }
    // 交差点では、横の道のぶんまで広く測れる。まわりのいちばん狭い所と比べて広すぎる所は使わず、前後の値で埋める
    ok(k) {
      let v = this.o.get(k);
      if (v !== undefined) return v;
      v = this.raw(k);
      if (v) {
        let m = v.L - v.R;
        for (let i = k - 9; i <= k + 9; i++) { const q = this.raw(i); if (q) m = Math.min(m, q.L - q.R); }
        if (v.L - v.R > m * 1.45 + 2.2) v = null;
      }
      this.o.set(k, v);
      return v;
    }
    fill(k) {
      let v = this.f.get(k);
      if (v !== undefined) return v;
      v = this.ok(k);
      if (!v) {
        let a = null, b = null, i = 0, j = 0;
        for (i = 1; i <= FILL && !(a = this.ok(k - i)); i++);
        for (j = 1; j <= FILL && !(b = this.ok(k + j)); j++);
        v = a && b ? { L: (a.L * j + b.L * i) / (i + j), R: (a.R * j + b.R * i) / (i + j) } : a || b || { L: 2, R: -2 };
      }
      if (v.L - v.R > MAXW) { const e = (v.L - v.R - MAXW) / 2; v = { L: v.L - e, R: v.R + e }; }
      this.f.set(k, v);
      return v;
    }
    // 道の左の端 L・右の端 R: 前後4mの内側の端を使い、前後10mでならす
    wide(al) {
      const f = Math.max(0, al) / 4, k0 = Math.floor(f);
      let w = 0, L = 0, R = 0;
      for (let k = k0 - 2; k <= k0 + 3; k++) {
        const u = 1 - Math.abs(k - f) / 2.6;
        if (u <= 0) continue;
        const a = this.fill(k - 1), b = this.fill(k), c = this.fill(k + 1);
        let l = Math.min(a.L, b.L, c.L), r = Math.max(a.R, b.R, c.R);
        if (l - r < 2.6) { const m = (b.L + b.R) / 2; (l = m + 1.3), (r = m - 1.3); }
        (w += u), (L += l * u), (R += r * u);
      }
      return { L: L / w, R: R / w };
    }
    // (x, z) は、道の上か。道のデータの形か、前後の道をまっすぐな帯と見た形の、どちらかの中(データの形には、すき間がある)
    on(x, z, al, W) {
      const C = this.C;
      if (W < 9) { const k = C.kindAt(x, z); if (k === 0 || k === 1 || k === 4) return true; }
      for (let a = Math.max(0, al - 26); a <= Math.min(C.len, al + 26); a += 2) {
        const p = C.at(a), dx = x - p.x, dz = z - p.z, f = dx * p.tx + dz * p.tz;
        if (f < -1.2 || f > 1.2) continue;
        const l = dx * p.tz - dz * p.tx, e = this.fill(Math.round(a / 4)); // 左が +
        if (l <= e.L && l >= e.R) return true;
      }
      return false;
    }
    row(i, o, k) {
      const C = this.C, al = Math.min(C.len, i), e = this.wide(al), W = e.L - e.R, hw = Math.max(1.2, W / 2 - EDGE), off = (e.L + e.R) / 2, p = C.lane(al, off, hw);
      const rx = -p.tz, rz = p.tx; // 右の向き
      let ml = 0.12, mr = 0.12;
      const P = (d) => this.on(p.x + rx * d, p.z + rz * d, al, W);
      if (!C.magma && (Math.abs(p.k) > 0.018 || !P(0.35 - hw) || !P(0) || !P(hw - 0.35))) {
        // 角: 内側は、縁石や塀の角を切らない所まで。外側は、交差点の広い所も少し使える。
        // 角と角の間: 丸めた線が、道の外へずれていることがある(最大3mほど)。まっすぐでも、道の上にない所は測り直す。
        // 道の上の点から始めて、左へ・右へ、道が続く所までを調べる。はじめの点は、角の外側から順に、線の近くで探す。なければ、もっと外で探す
        const sg = p.k > 0 ? 1 : -1, O = hw + 2.5, at = [-0.75, -0.3, 0.3, 0.75].map((u) => sg * hw * u);
        for (let d = hw; d < hw + 4; d += 0.5) at.push(-sg * d, sg * d);
        for (const d0 of at) {
          if (!P(d0)) continue;
          let a = d0, b = d0; // 先に線の側のふちを決めて、反対側は、そこから道の幅のぶんまで
          if (d0 < 0) { while (b < O && P(b + 0.25)) b += 0.25; while (a > Math.min(-O, b - W) && P(a - 0.25)) a -= 0.25; }
          else { while (a > -O && P(a - 0.25)) a -= 0.25; while (b < Math.max(O, a + W) && P(b + 0.25)) b += 0.25; }
          if (b - a > 1.6) { (ml = -a - EDGE - hw + 0.12), (mr = b - EDGE - hw + 0.12); break; }
        }
      }
      const q = this.wl.get(i);
      if (q) (ml = Math.min(ml, q[0] - hw)), (mr = Math.min(mr, q[1] - hw));
      (this.of[i] = off), (this.lm[i * 2] = off + hw + ml), (this.lm[i * 2 + 1] = off - hw - mr);
      const w = Math.min(2.6, hw * 0.7), sl = (C.H(p.x + rx * w, p.z + rz * w) - C.H(p.x - rx * w, p.z - rz * w)) / (2 * w);
      let fl = 0;
      for (const g of this.kp) if (al >= g[0] && al <= g[1]) fl |= g[2] || KEEP;
      if (C.gaps) for (const g of C.gaps) if (al > g[0] && al < g[1]) fl |= GAP;
      (o[k] = p.x), (o[k + 1] = C.H(p.x, p.z) + (C.magma ? LIFT : KT.lift(C.kindAt(p.x, p.z)))), (o[k + 2] = p.z), (o[k + 3] = hw), (o[k + 4] = ml), (o[k + 5] = mr), (o[k + 6] = Math.max(-0.12, Math.min(0.12, sl))), (o[k + 7] = fl), (o[k + 8] = 0), (o[k + 9] = 0);
    }
    // 建物の壁や外階段が、帯の中へはみ出している所(点 i): 帯の端を、まん中から左へ l m・右へ r m までにする。前後は少しずつ広げる
    wall(i, l, r) {
      for (let j = Math.max(0, i - WR); j <= Math.min(this.n - 1, i + WR); j++) {
        const q = this.wl.get(j) || [99, 99], k = Math.abs(j - i), u = k * 0.06 + Math.max(0, k - 12) * 0.26; // kart/src/open.cpp の openWall と同じ式
        this.wl.set(j, [Math.min(q[0], l + u), Math.min(q[1], r + u)]);
        (this.lm[j * 2] = Math.min(this.lm[j * 2], this.of[j] + l + u)), (this.lm[j * 2 + 1] = Math.max(this.lm[j * 2 + 1], this.of[j] - r - u));
      }
    }
    // 街の車が通ってよい左右の端: 選手が走れる端(柵を置く所)の、内側。車の長さと、行く先(dir の向き)のぶんも見る
    lim(al, dir = 0, far = 9) {
      const w = this.wide(al), i = Math.round(al);
      let L = w.L, R = w.R;
      far = Math.round(far);
      for (let j = Math.max(0, i - (dir < 0 ? far : 4)), e = Math.min(this.n - 1, i + (dir > 0 ? far : 4)); j <= e; j++) { const a = this.lm[j * 2], b = this.lm[j * 2 + 1]; if (a < L) L = a; if (b > R) R = b; }
      if (L - R < 2.4) { const m = (L + R) / 2; (L = m + 1.2), (R = m - 1.2); }
      return { L, R };
    }
    // 左の柵を置く線の、いちばん外側(歩道の人は、これより外を歩く)
    outer(al) {
      let m = -99;
      for (let j = Math.max(0, Math.round(al) - 2), e = Math.min(this.n - 1, Math.round(al) + 2); j <= e; j++) if (this.lm[j * 2] > m) m = this.lm[j * 2];
      return m;
    }
    dirty(a0, a1) {
      const k0 = Math.floor(a0 / 4) - 3, k1 = Math.ceil(a1 / 4) + 3;
      for (let k = k0; k <= k1; k++) this.w.delete(k);
      for (let k = k0 - 9; k <= k1 + 9; k++) this.o.delete(k);
      for (let k = k0 - 9 - FILL; k <= k1 + 9 + FILL; k++) this.f.delete(k);
      const i0 = Math.max(0, Math.floor(a0) - 60), i1 = Math.min(this.n - 1, Math.ceil(a1) + 60);
      if (i1 < i0) return;
      this.i1 < this.i0 ? ((this.i0 = i0), (this.i1 = i1)) : ((this.i0 = Math.min(this.i0, i0)), (this.i1 = Math.max(this.i1, i1)));
    }
    // 変わった点を、out(Float32Array)に書く。ms だけ使う。できたら [はじめ, おわり] を返す
    step(out, ms) {
      if (this.i1 < this.i0) return null;
      const t0 = performance.now();
      if (this.a == null) (this.a = this.i0), (this.kp = this.C.keep());
      while (this.i0 <= this.i1) {
        this.row(this.i0, out, this.i0 * F), this.i0++;
        if (!(this.i0 & 7) && performance.now() - t0 > ms) return null;
      }
      const r = [this.a, this.i1];
      return (this.a = null), (this.i0 = 1), (this.i1 = 0), r;
    }
  };
  // 街の持ち物から、C を作る
  KT.roadOf = (S, City, magma) => ({
    len: S.route.length,
    lane: City.lane,
    at: City.at,
    H: City._H,
    edge: magma ? (al) => { const q = S.Roads.ride(al); return { L: q.off + 0.9, R: q.off + 0.9 - q.W }; } : S.Roads.edge,
    kindAt: S.Roads.kindAt,
    gaps: magma ? magma.jumps.map((j) => [j.a0, j.a1]) : null,
    magma: !!magma,
    keep: () => {
      const k = [];
      if (magma) for (const j of magma.jumps) k.push([j.k0 - 30, j.l1 + 40]);
      for (const c of S.Roads.crossings() || []) k.push([c[0] - 3, c[1] + 3, WALK]);
      for (const x of S.Trains.xings ? S.Trains.xings() : []) { const g = x.xg || x; if (g && g.al != null) k.push([g.al - 16, g.al + 16]); }
      if (S.Xing.any()) for (const d of S.Xing.list()) k.push([d.s0 - 5, d.s1 + 5]);
      return k;
    },
  });
})();
