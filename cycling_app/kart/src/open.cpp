// 行って終わりのコース(本物の街・マグマの谷): 画面側が渡した道の点(約1mごと)から、コースの形・走りやすい線・仕掛けを作る。
// 道幅のデータは走りながら届くので、届いた所だけを作り直せる(openSet)
#include "sim.h"

const int OPEN_F = 10;    // 1つの点の数: x y z 半分の幅 左の余白 右の余白 横の傾き(右へ1mで上がる高さ) 印 路面 予備
const F BLOCK = 300;      // 仕掛けを並べる区切りの長さ
const int B_BOX = 5, B_COIN = 14, B_PAD = 1, B_RAMP = 1; // 区切り1つぶんの数
const F OFF_S = -1e6f;    // 使わない分の置き場所

void Track::openInit(int n_, F ds_, F start, F goal, int lp) {
  *this = Track();
  loop = false, n = n_, ds = ds_, len = (n_ - 1) * ds_, startS = start, goalS = goal, laps = lp, dry = true;
  s.assign(n, Smp()), lineK.assign(n, 0.f);
  for (int i = 0; i < n; i++) { Smp& e = s[i]; e.t = V3(0, 0, 1), e.r = V3(-1, 0, 0), e.n = V3(0, 1, 0), e.hw = 3, e.k = 0, e.line = 0, e.ml = e.mr = .2f, e.fl = FL_WALL_L | FL_WALL_R, e.surf = SF_ROAD; }
  offSurf = SF_ROAD;
}

void Track::openSet(const F* in, int i0, int i1) {
  i0 = std::max(0, i0), i1 = std::min(n - 1, i1);
  if (i1 < i0) return;
  for (int i = i0; i <= i1; i++) {
    const F* q = in + i * OPEN_F;
    Smp& e = s[i];
    e.p = V3(q[0], q[1], q[2]), e.hw = std::max(1.f, q[3]), e.ml = q[4], e.mr = q[5], e.r.y = q[6], e.fl = (int)q[7] | FL_WALL_L | FL_WALL_R, e.surf = (int)q[8];
  }
  for (int it = 0; it < 3; it++) { // 左右の余白は、急に変わらないように
    std::vector<F> L(i1 - i0 + 1), R_(i1 - i0 + 1);
    for (int i = i0; i <= i1; i++) { const Smp &p = s[wrap(i - 1)], &c = s[i], &q = s[wrap(i + 1)]; L[i - i0] = std::min(c.hw + c.ml, (p.hw + p.ml + 2 * (c.hw + c.ml) + q.hw + q.ml) / 4 + .05f), R_[i - i0] = std::min(c.hw + c.mr, (p.hw + p.mr + 2 * (c.hw + c.mr) + q.hw + q.mr) / 4 + .05f); }
    for (int i = i0; i <= i1; i++) s[i].ml = L[i - i0] - s[i].hw, s[i].mr = R_[i - i0] - s[i].hw;
  }
  int a = std::max(0, i0 - 4), b = std::min(n - 1, i1 + 4);
  for (int i = a; i <= b; i++) {
    Smp& e = s[i];
    F sl = in[i * OPEN_F + 6];
    V3 d = s[wrap(i + 1)].p - s[wrap(i - 1)].p;
    if (d.x * d.x + d.z * d.z < 1e-6f) d = i ? s[i - 1].t : V3(0, 0, 1);
    e.t = norm(d);
    V3 r = norm(cross(e.t, V3(0, 1, 0)));
    e.r = norm(V3(r.x, sl, r.z)), e.n = norm(cross(e.r, e.t));
  }
  for (int i = a; i <= b; i++) { // 曲がり具合は、本当の長さで測る(角を丸めた所では、点の間が 1m より短い)
    int p = wrap(i - 3), q = wrap(i + 3);
    F L = 0;
    for (int j = p; j < q; j++) { V3 v = s[j + 1].p - s[j].p; L += std::sqrt(v.x * v.x + v.z * v.z); }
    V3 u = s[p].t, v = s[q].t;
    s[i].k = L > .3f ? -wrapA(std::atan2(v.x, v.z) - std::atan2(u.x, u.z)) / L : 0;
  }
  openLine(i0 - 40, i1 + 40);
  for (int b_ = 0; b_ < nBlock; b_++) { F q = startS + 60 + b_ * BLOCK; if (q < i1 * ds + 80 && q + BLOCK > i0 * ds - 20) openBlock(b_); }
}

// 建物の壁や外階段が、道の中へはみ出している所(点 i): 道の端を、まん中から左へ l m・右へ r m までにする。前後は少しずつ広げる(js/kart/road.js の wall と同じ)
void Track::openWall(int i, F l, F r) {
  for (int j = std::max(0, i - 30); j <= std::min(n - 1, i + 30); j++) {
    Smp& c = s[j];
    F k = std::abs(j - i), u = k * .06f + std::max(0.f, k - 12) * .26f;
    c.ml = std::min(c.ml, l + u - c.hw), c.mr = std::min(c.mr, r + u - c.hw), c.line = clampf(c.line, lo(c, gapOf(c)), hi(c, gapOf(c)));
  }
}

// 走りやすい線: 道の幅の中で、曲がり具合がなるべくゆっくり変わる線(粗い点から、細かい点へ)
void Track::openLine(int i0, int i1) {
  i0 = std::max(0, i0), i1 = std::min(n - 1, i1);
  std::vector<F> o(n);
  for (int i = 0; i < n; i++) o[i] = s[i].line;
  auto cl = [&](int i, F x) { const Smp& c = s[i]; F g = c.fl & FL_GAP ? .4f : 1.f; return clampf(x, lo(c, gapOf(c)) * g, hi(c, gapOf(c)) * g); };
  struct P2 { F x, z; };
  auto P = [&](int i) { const Smp& c = s[i]; return P2{c.p.x + c.r.x * o[i], c.p.z + c.r.z * o[i]}; };
  for (int st = 32; st >= 1; st >>= 1) {
    int a = (i0 + st - 1) / st * st, b = i1 / st * st;
    if (st < 32) for (int i = a; i <= b; i += st) if ((i / st) & 1) { int p = std::max(0, i - st), q = std::min(n - 1, i + st); o[i] = cl(i, (o[p] + o[q]) * .5f); }
    for (int it = 0, N = st > 2 ? 160 : st == 2 ? 60 : 24; it < N; it++)
      for (int i = a; i <= b; i += st) {
        if (i - 2 * st < 0 || i + 2 * st >= n) continue;
        P2 m1 = P(i - st), m2 = P(i - 2 * st), p1 = P(i + st), p2 = P(i + 2 * st);
        const Smp& c = s[i];
        F x = (4 * (m1.x + p1.x) - m2.x - p2.x) / 6 - c.p.x, z = (4 * (m1.z + p1.z) - m2.z - p2.z) / 6 - c.p.z;
        o[i] = cl(i, x * c.r.x + z * c.r.z);
      }
  }
  for (int i = i0; i <= i1; i++) s[i].line = o[i];
  // その線の曲がり具合
  std::vector<F> q(i1 - i0 + 1);
  for (int i = i0; i <= i1; i++) {
    int a = wrap(i - 3), b = wrap(i + 3);
    if (b - a < 4) { q[i - i0] = 0; continue; }
    P2 u = P(a), v = P(i), w = P(b);
    F ax = v.x - u.x, az = v.z - u.z, bx = w.x - v.x, bz = w.z - v.z, l = (std::hypot(ax, az) + std::hypot(bx, bz)) * .5f;
    q[i - i0] = l > .2f ? -wrapA(std::atan2(bx, bz) - std::atan2(ax, az)) / l : 0;
  }
  for (int i = i0; i <= i1; i++) { F m = 0; int c = 0; for (int j = std::max(i0, i - 2); j <= std::min(i1, i + 2); j++) m += q[j - i0], c++; lineK[i] = m / c; }
}

// 区切り b の仕掛け(箱・コイン・ダッシュ板・ジャンプ台)を並べ直す。置く場所は、いつも同じ道なら同じ
void Track::openBlock(int b) {
  F s0 = startS + 60 + b * BLOCK, end = goalS - 45;
  auto hs = [&](int k) { return hashf(b * 31 + k, seed * 17 + 5); };
  // q−a 〜 q+c が、まっすぐで広い所か(kmax: 曲がり具合の上限 w: いる半分の幅 body: 仕掛けそのものの長さ。その先は、横断歩道があっても、少し細くてもよい)
  auto good = [&](F q, F a, F c, F kmax, F w, F body) {
    if (q - a < startS + 20 || q + c > end + 30) return false;
    for (F x = q - a; x <= q + c; x += 2) {
      const Smp& e = at(x);
      if ((e.fl & (FL_GAP | FL_KEEP)) || ((e.fl & FL_WALK) && x > q - 4 && x < q + body) || std::fabs(e.k) > kmax || e.hw < (x < q + body ? w : w * .8f)) return false;
    }
    return true;
  };
  // ジャンプ台 r から飛んでいる間の所と、重なるか
  auto under = [&](const Ramp& r, F x) { return r.s0 > 0 && x > r.s0 - 12 && x < r.s1 + 48; };
  auto find = [&](F q, F rng, F a, F c, F kmax, F w, F body, auto bad) {
    for (F o = 0; o <= rng; o += 4) for (F x : {q + o, q - o}) if (!bad(x) && good(x, a, c, kmax, w, body)) return x;
    return OFF_S;
  };
  auto put = [&](Spot& q, F ss, F d, F h) { q.s = ss, q.d = d, q.h = h, q.p = pos(ss, d, h), q.t = 0; };
  Spot *bx = &boxes[b * B_BOX], *co = &coins[b * B_COIN];
  Pad& pd = pads[b * B_PAD];
  Ramp& rp = ramps[b * B_RAMP];
  for (int i = 0; i < B_BOX; i++) bx[i] = {OFF_S, 0, 0, V3(0, -9999, 0), 1e9f};
  for (int i = 0; i < B_COIN; i++) co[i] = {OFF_S, 0, 0, V3(0, -9999, 0), 1e9f};
  pd = {OFF_S, 0, 0, 0}, rp = {OFF_S, OFF_S, 0, 0, 0, 0};
  // 箱の列
  const Ramp none = {OFF_S, OFF_S, 0, 0, 0, 0}, &rb = b ? ramps[(b - 1) * B_RAMP] : none;
  F q = find(s0 + 40, 60, 6, 12, .022f, 1.5f, 99, [&](F x) { return under(rb, x); });
  if (q > 0) {
    F hw = 99;
    for (F x = q - 3; x <= q + 3; x += 1) hw = std::min(hw, at(x).hw);
    int m = (int)clampf((hw - 1.0f) * 2 / 2.0f + 1, 2, B_BOX);
    F w = std::min(hw - 1.0f, (m - 1) * 1.35f);
    for (int i = 0; i < m; i++) put(bx[i], q, mix(-w, w, (F)i / (m - 1)), 1.1f);
  }
  // ジャンプ台: 左のはしに置く(車は、右へよけて通れる)
  int nc = 0;
  auto coin = [&](F ss, F d, F h) { if (nc < B_COIN) put(co[nc++], ss, clampf(d, -(at(ss).hw - .7f), at(ss).hw - .7f), h); };
  if (hs(1) < .92f) {
    F r0 = find(s0 + 205, 100, 14, 54, .012f, 2.5f, 9, [&](F x) { return q > 0 && q > x - 12 && q < x + 54; });
    if (r0 > 0) {
      const Smp& e = at(r0 + 3);
      F w = clampf(e.hw * .72f, 1.8f, 4.2f), d0 = -(e.hw - .2f);
      rp = {r0, r0 + 6.5f, d0, d0 + w, 1.15f, 1};
      for (int i = 0; i < 4; i++) { F x = 7 + i * 6, dc = d0 + w * .5f; coin(rp.s1 + x, dc, arcH(rp, dc, x, 27, 8.8f)); } // 飛んでいく線の上
    }
  }
  // ダッシュ板
  F ps = find(s0 + 125, 45, 6, 58, .012f, 1.8f, 6, [&](F x) { return under(rp, x); });
  if (ps > 0) { F hw = at(ps).hw, w = clampf(hw * .42f, .8f, 1.5f), g = std::max(0.f, hw - w - .35f); pd = {ps, mix(-g, g, hs(2)), 2.6f, w}; }
  // コイン: 走りやすい線の上と、道のはし
  auto line = [&](F a, int m, F off) {
    for (int i = 0; i < m; i++) { F x = a + i * 5.5f; if (x > end || x < startS + 25) continue; if (at(x).fl & FL_GAP) continue; if (rp.s0 > 0 && x > rp.s0 - 3 && x < rp.s1 + 44) continue; coin(x, lineAt(x) * .9f + off, .85f); }
  };
  line(s0 + 72 + hs(3) * 20, 5, (hs(4) - .5f) * 2.4f);
  line(s0 + 240 + hs(5) * 25, 5, (hs(6) - .5f) * 3.2f);
}

void Track::openSpots(int sd) {
  seed = sd, nBlock = std::max(1, (int)((goalS - startS - 100) / BLOCK));
  Spot off = {OFF_S, 0, 0, V3(0, -9999, 0), 1e9f};
  boxes.assign(nBlock * B_BOX, off), coins.assign(nBlock * B_COIN, off), pads.assign(nBlock * B_PAD, Pad{OFF_S, 0, 0, 0}), ramps.assign(nBlock * B_RAMP, Ramp{OFF_S, OFF_S, 0, 0, 0, 0});
  for (int b = 0; b < nBlock; b++) openBlock(b);
}

// ---- 街の車・自転車の人・歩く人(画面側が、毎コマ場所を渡す) ----
void Sim::movers(Racer& r, F h) {
  const Smp& e = t->s[r.idx];
  if (r.state == RS_FALL || r.p.y - t->baseY(r.s, r.d) > 1.7f) return; // 飛んでいる間は、上を通る
  F lo = Track::lo(e, .38f), hi = Track::hi(e, .38f), dd = 0, latV = dot(fwdOf(r.dir) * r.v + rightOf(r.dir) * r.slide + r.kick, norm(V3(e.r.x, 0, e.r.z)));
  for (int i = 0; i < nmv; i++) {
    Mover& m = mv[i];
    if (m.type == 4) continue; // 落ちてくる物の当たりは、画面側(js/hazard.js)が決める
    F a = t->diff(r.s, m.s), b = m.d - r.d, cl = r.v - m.v;
    bool ghost = r.inv > 0 || r.star > 0 || r.train > 0 || r.state == RS_CRASH;
    if (m.type != 1 || (ghost && a > m.hl)) { // 人には、当たらない: 近づいたら、手前で横へよけて通る(無敵の間・転んですべっている間は、車も)
      F ha = m.type == 1 ? m.hl + .85f : .8f, w = m.type == 1 ? m.hw + .45f : .98f, wm = m.type == 1 ? m.hw + .3f : .62f; // 前後の半分・あけたい幅・いちばん狭くてもあける幅
      if (a < -ha - .3f || a > ha + 1.2f + std::max(0.f, cl) * .55f) continue;
      F T_ = std::max(.04f, (a - ha) / std::max(1.f, cl)), pd = r.d + clampf(latV * std::min(T_, .5f), -1.6f, 1.6f), b2 = m.d - pd;
      if (std::fabs(b2) >= w && (a > ha + .4f || std::fabs(b) >= w)) continue;
      F sd = std::fabs(b) > .25f ? (b > 0 ? -1.f : 1.f) : (b2 > 0 ? -1.f : 1.f), to = m.d + sd * w;
      if (sd < 0 ? m.d - wm < lo : m.d + wm > hi) {
        if (sd < 0 ? m.d + wm <= hi : m.d - wm >= lo) to = m.d - sd * w;
        else if (a > ha - .2f) { r.v = std::min(r.v, std::max(0.f, m.v + (a - ha) * 3)); m.hit = std::max(m.hit, 1.f); continue; } // どちらも通れない: 後ろで待つ
      }
      dd += clampf((clampf(to, lo, hi) - pd) / T_, -15, 15) * h;
      if (a < ha + 2) m.hit = std::max(m.hit, 1.f), r.v = damp(r.v, std::min(r.v, 15.f), 1.2f, h);
      if (m.type != 1) continue;
    }
    F pa = m.hl + .85f - std::fabs(a), pb = m.hw + .32f - std::fabs(b);
    if (pa <= 0 || pb <= 0) continue;
    m.hit = std::max(m.hit, 1.f);
    if (pb < .30f || pb < pa * .6f || ghost) { // 横からこする: 外へ押し出す
      F sg = b > 0 ? -1.f : 1.f;
      if (r.d + sg * pb < lo || r.d + sg * pb > hi) { // 柵があって、横へは逃げられない: 車の速さまで落とす。車の前か後ろのはしなら、前後へ離れる
        if (!ghost) r.v = std::min(r.v, std::max(0.f, m.v));
        if (pa < 1.3f && r.v < 7) r.p += fwdOf(t->yawAt(r.s)) * ((a > 0 ? -pa : pa) * std::min(1.f, 6 * h));
        continue;
      }
      dd += sg * std::min(pb, (ghost ? 14.f : 9.f) * h), r.v *= 1 - .6f * h;
      if (r.bumpT <= 0) r.bumpT = .35f, event(EV_BUMP, r.id, r.p, 100, i, 2);
    } else { // 前・後ろからぶつかる
      if (cl * sgn(a) > 5 && hit(r, cl * sgn(a) > 16, -1, 100)) m.hit = 2;
      if (r.v < 6) { // 止まったら、空いている側へずれて、また走り出せるように。相手は、動けないままなら、自分が行きたい側へ(はさまって、にらみ合いになるため)
        F sd = m.d - m.hw - .34f < lo || (b < 0 && m.d + m.hw + .34f <= hi) ? 1.f : -1.f, go = r.lane - r.d;
        bool stuck = r.stuckT > .4f && std::fabs(go) > .3f;
        dd += (stuck ? sgn(go) * 3.6f : sd * 2.6f) * h;
      }
      F q = a > 0 ? -pa : pa;
      r.p += fwdOf(t->yawAt(r.s)) * (q * std::min(1.f, 20 * h));
      if (a > 0) r.v = std::min(r.v, std::max(-1.f, m.v * .8f));
    }
  }
  if (dd != 0) {
    F to = clampf(r.d + dd, lo, hi), q = to - r.d, rl = std::sqrt(e.r.x * e.r.x + e.r.z * e.r.z);
    r.p.x += e.r.x / rl * q, r.p.z += e.r.z / rl * q, r.d = to;
  }
}

// 街の直角の角では、少し小さく回れるようにする(1〜1.6倍)
F Sim::tightK(F k) { return 1 + .6f * smooth(.05f, .15f, std::fabs(k)); }
F Sim::tightAt(F s) const {
  F k = 0;
  for (int i = -1; i < 4; i++) k = std::max(k, std::fabs(t->lineK[t->wrap((int)((s + i * 2) / t->ds + .5f))]));
  return tightK(k);
}
// この先の角を曲がりきれる速さ。wm: 向きを変えられる速さ(rad/s) dec: 手前で落とす強さ
F Sim::cornerV(F s, F wm, F dec) const {
  F cap = 1e9f;
  for (int i = 0; i < 20; i++) {
    F a = i * 3.2f, k = std::fabs(t->lineK[t->wrap((int)((s + a) / t->ds + .5f))]);
    if (k < .02f) continue;
    F vc = wm * tightK(k) / k;
    cap = std::min(cap, std::sqrt(vc * vc + 2 * dec * std::max(0.f, a - 2)));
  }
  return cap;
}

// 相手が、車や人をよける・きつい角の手前で速さを落とす。want: 行きたい横の場所 lo・hi: 道の中の、行ける左と右の限り(せまいすき間を抜けるときは、広げる)。返り値: 出してよい速さ
F Sim::openLane(Racer& r, F& want, F& lo, F& hi, bool& hurry) {
  F v = std::max(4.f, r.v), cap = 1e9f;
  // 車 m の横の x に、ほかの車や人がいるか
  auto shut = [&](F x, const Mover& m) {
    for (int j = 0; j < nmv; j++) { const Mover& o = mv[j]; if (&o != &m && o.type != 4 && std::fabs(t->diff(m.s, o.s)) < m.hl + o.hl + 1.5f && std::fabs(o.d - x) < o.hw + .5f) return true; }
    return false;
  };
  for (int pass = 0; pass < 2; pass++)
    for (int i = 0; i < nmv; i++) {
      const Mover& m = mv[i];
      if (m.type == 4 && ((int)m.pad >> r.id & 1)) continue; // この人は、落ちてくる物の しるし を見落としている
      F a = t->diff(r.s, m.s), cl = std::max(1.f, v - m.v);
      if (a < -m.hl - 1.2f || a > 8 + cl * 1.6f) continue;
      F need = m.hw + (m.type == 1 ? 1.0f : m.type == 4 ? .55f : .95f), L = m.d - need, R_ = m.d + need;
      if (want <= L || want >= R_) { if ((r.d - m.d) * (want - m.d) > 0 || a > 12) continue; } // もう、よけた側にいる
      bool car = m.type == 1, okL = L > lo && !(car && shut(L, m)), okR = R_ < hi && !(car && shut(R_, m));
      if (okL && okR) want = std::fabs(L - r.d) < std::fabs(R_ - r.d) ? L : R_;
      else if (okL) want = L;
      else if (okR) want = R_;
      else if (car) { // ゆったりとは抜けられない: 体の幅だけ空いていれば、ゆっくり抜ける。それも無理なら、後ろにつく
        const Smp& e = t->at(m.s);
        F n2 = m.hw + .5f, l2 = Track::lo(e, .42f), h2 = Track::hi(e, .42f), xl = (l2 + m.d - n2) * .5f, xr = (h2 + m.d + n2) * .5f;
        bool tl = m.d - n2 >= l2 && !shut(xl, m), tr = m.d + n2 <= h2 && !shut(xr, m);
        if (tl || tr) {
          want = tl && (!tr || std::fabs(xl - r.d) < std::fabs(xr - r.d)) ? xl : xr;
          lo = std::min(lo, want), hi = std::max(hi, want);
          if (a > 0) cap = std::min(cap, 7 + std::max(0.f, m.v) + std::max(0.f, a - m.hl - 4) * .9f);
        } else if (a > 0) cap = std::min(cap, std::max(0.f, m.v + (a - m.hl - 3) * 1.1f));
      }
      hurry = true;
    }
  const BikeDef& B = BIKES[r.bike];
  cap = std::min(cap, cornerV(r.s, r.dd || r.aiDrift ? 1.66f * B.drift : 1.20f * B.turn, 15));
  if (r.fin) { // ゴールのあとは、着いた順に場所をあけて止まる
    F stop = std::min(t->len - 3, t->goalS + 62 - 6.5f * r.rank), room = stop - r.s;
    cap = std::min(cap, room > .5f ? std::sqrt(2 * 7 * room) : 0.f);
  }
  return cap;
}

// 紹介の場面: スタートの先をひと走り → 前から選手の列へ → 列のまわり
void Sim::openIntro(F T, V3& eye, V3& at, F& fov) const {
  F s = t->startS;
  auto P = [&](F a, F u, F y) { const Smp& e = t->at(s + a); return t->pos(s + a, u * std::max(.5f, e.hw - .6f), y); };
  if (T < 3.4f) { F k = smooth(-.6f, 3.8f, T); F a = mix(4.f, 92.f, k); eye = P(a, .35f - .5f * k, mix(5.2f, 2.6f, k)), at = P(a + 22, 0, mix(2.2f, 1.6f, k)), fov = 56; }
  else if (T < 6.4f) { F k = smooth(3.1f, 6.7f, T); F a = mix(46.f, 9.f, k); eye = P(a, mix(-.7f, .55f, k), mix(1.0f, 1.5f, k)), at = P(a - 14, 0, 1.1f), fov = 46; }
  else { F k = smooth(6.4f, 9.0f, T); eye = mix(P(6.5f, -.8f, .9f), P(1.5f, .8f, 1.9f), k), at = mix(P(-4, 0, 1.1f), P(-6, 0, 1.0f), k), fov = 48; }
}
