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
  taper(i0, i1);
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

// 道の端が、急に内側へ寄る所(角の外側の広い所の終わりなど): 選手がいきなり横へ飛ばされないように、手前から少しずつ寄せる。
// 1m 進む間に寄せるのは TAPER m まで。細い所を過ぎたら、少し早く広げる。柵も、この線にそって斜めに並ぶ。
// 右へ左へ道がずれる所で、両側から寄せて細くなりすぎるときは、通れる幅 SLIM m を残す
const F TAPER = .30f, FLARE = .7f, SLIM = 2.4f;
void Track::taper(int i0, int i1) {
  auto cut = [&](Smp& c, const Smp& o, F u) { c.ml = std::min(c.ml, o.hw + o.ml + u - c.hw), c.mr = std::min(c.mr, o.hw + o.mr + u - c.hw); };
  for (int i = std::min(i1, n - 2); i >= std::max(0, i0 - 30); i--) cut(s[i], s[i + 1], TAPER * ds);
  for (int i = std::max(1, i0); i <= std::min(n - 1, i1 + 12); i++) cut(s[i], s[i - 1], FLARE * ds);
  for (int i = std::max(0, i0 - 30); i <= std::min(n - 1, i1 + 12); i++) { Smp& c = s[i]; F g = (SLIM - (2 * c.hw + c.ml + c.mr)) / 2; if (g > 0) c.ml += g, c.mr += g; }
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
      if ((e.fl & (FL_GAP | FL_KEEP)) || ((e.fl & FL_WALK) && x > q - 4 && x < q + body) || std::fabs(e.k) > kmax || half(e) < (x < q + body ? w : w * .8f)) return false;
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
    for (F x = q - 3; x <= q + 3; x += 1) hw = std::min(hw, half(at(x)));
    int m = (int)clampf((hw - 1.0f) * 2 / 2.0f + 1, 2, B_BOX);
    F w = std::min(hw - 1.0f, (m - 1) * 1.35f);
    for (int i = 0; i < m; i++) put(bx[i], q, mix(-w, w, (F)i / (m - 1)), 1.1f);
  }
  // ジャンプ台: 左のはしに置く(車は、右へよけて通れる)
  int nc = 0;
  auto coin = [&](F ss, F d, F h) { if (nc < B_COIN) put(co[nc++], ss, clampf(d, -(half(at(ss)) - .7f), half(at(ss)) - .7f), h); };
  if (hs(1) < .92f) {
    F r0 = find(s0 + 205, 100, 14, 54, .012f, 2.5f, 9, [&](F x) { return q > 0 && q > x - 12 && q < x + 54; });
    if (r0 > 0) {
      const Smp& e = at(r0 + 3);
      F hw = half(e), w = clampf(hw * .72f, 1.8f, 4.2f), d0 = -(hw - .2f);
      rp = {r0, r0 + 6.5f, d0, d0 + w, 1.15f, 1};
      for (int i = 0; i < 4; i++) { F x = 7 + i * 6, dc = d0 + w * .5f; coin(rp.s1 + x, dc, arcH(rp, dc, x, 27, 8.8f)); } // 飛んでいく線の上
    }
  }
  // ダッシュ板
  F ps = find(s0 + 125, 45, 6, 58, .012f, 1.8f, 6, [&](F x) { return under(rp, x); });
  if (ps > 0) { F hw = half(at(ps)), w = clampf(hw * .42f, .8f, 1.5f), g = std::max(0.f, hw - w - .35f); pd = {ps, mix(-g, g, hs(2)), 2.6f, w}; }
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
Sim::Box Sim::boxOf(const Racer& r, const Mover& m, F dd) const {
  const F y = t->yawAt(r.s);
  const V3 fw = fwdOf(y), rt = rightOf(y), C = t->pos(m.s, m.d), X(C.x - r.p.x - rt.x * dd, 0, C.z - r.p.z - rt.z * dd);
  Box B;
  B.uy = t->yawAt(m.s) - m.pad, B.hl = m.hl, B.hw = m.hw, B.u = fwdOf(B.uy);
  if (std::fabs(dot(B.u, fw)) < .7f) B.uy += PI * .5f, B.u = fwdOf(B.uy), std::swap(B.hl, B.hw);
  if (dot(B.u, fw) < 0) B.uy += PI, B.u = fwdOf(B.uy);
  B.w = V3(-B.u.z, 0, B.u.x), B.a = dot(X, B.u), B.b = dot(X, B.w), B.c = std::max(.7f, dot(B.u, fw));
  return B;
}
void Sim::swing(Racer& r, F h) {
  if (r.fly || r.state == RS_FALL || r.state == RS_CRASH || r.train > 0) return;
  const F REACH = .86f, yaw = t->yawAt(r.s); // まん中から、前輪・後輪の先まで
  F yl = -9, yh = 9, ll = -9, lh = 9;        // 道の向きから見た、車体の向きと、傾きの限り
  auto side = [&](F D, F dir) { // 横に D m 離れて、dir の向きの面がある
    if (D >= REACH) return;
    F k = std::asin(sat((D - .02f) / REACH));
    yl = std::max(yl, dir - k), yh = std::min(yh, dir + k);
  };
  const Smp &e = t->s[r.idx], &p = t->s[t->wrap(r.idx - 1)], &q = t->s[t->wrap(r.idx + 1)];
  F l = Track::lo(e, 0), g = Track::hi(e, 0);
  if (!t->loop) t->edge(r.s, 0, l, g);
  auto dirOf = [&](F a, F b) { return t->loop ? 0.f : -std::atan(clampf((b - a) / (2 * t->ds), -.7f, .7f)); };
  if (e.fl & FL_WALL_L) side(r.d - l, dirOf(Track::lo(p, 0), Track::lo(q, 0)));
  if (e.fl & FL_WALL_R) side(g - r.d, dirOf(Track::hi(p, 0), Track::hi(q, 0)));
  if (r.p.y - t->baseY(r.s, r.d) < 1.7f)
    for (int i = 0; i < nmv; i++) {
      const Mover& m = mv[i];
      if (m.type != 1 || std::fabs(t->diff(r.s, m.s)) > m.hl + m.hw + 9) continue;
      const Box B = boxOf(r, m);
      const F x = std::fabs(B.a) - B.hl, y = std::fabs(B.b) - B.hw, cl = (r.v - m.v) * (B.a > 0 ? 1.f : -1.f);
      if (y >= REACH || (y < 0 && x < .8f)) continue;
      const F D = std::max(y, 0.f) + std::max(0.f, x - .8f) * REACH / (std::max(1.f, cl) * .20f), k = std::asin(sat((D + .15f) / 1.3f)); // 近づいていくときは、少し手前から、なめらかに
      side(D, wrapA(B.uy - yaw));
      if (D < REACH) B.b < 0 ? ll = std::max(ll, -k) : lh = std::min(lh, k);
    }
  if (yl > yh) yl = yh = (yl + yh) * .5f;
  const F tot = wrapA(r.dir + r.body - yaw);
  if (std::fabs(tot) < 1.7f) r.body += clampf(tot, yl, yh) - tot;
  r.lean = clampf(r.lean, std::min(ll, 0.f), std::max(lh, 0.f));
}
void Sim::movers(Racer& r, F h) {
  const Smp& e = t->s[r.idx];
  if (r.state == RS_FALL || r.p.y - t->baseY(r.s, r.d) > (r.state == RS_FLIP ? 3.2f : 1.7f)) return; // 飛んでいる間は、上を通る(はねとばされただけのときは、車の上へは行かない)
  const V3 rr = norm(V3(e.r.x, 0, e.r.z));
  const F yaw = t->yawAt(r.s), latV = dot(fwdOf(r.dir) * r.v + rightOf(r.dir) * r.slide + r.kick, rr);
  const bool ghost = r.inv > 0 || r.star > 0 || r.train > 0 || r.state == RS_CRASH;
  F lo, hi, dd = 0;
  bool pin = false; // 車や人にふさがれて、動けないでいる
  t->edge(r.s, .38f, lo, hi);
  Slant sl[MAXMV];
  for (int i = 0; i < nmv; i++) sl[i] = slantOf(mv[i]);
  auto mid = [&](int j, F u) { return mv[j].d + sl[j].T * clampf(u, -mv[j].hl, mv[j].hl); }; // 車 j のまん中の線の、横の場所(u: 車のまん中から、前へ何m)
  auto body = [&](F x) { // 横の場所 x に、車の体があるか
    for (int j = 0; j < nmv; j++) { const Mover& o = mv[j]; F u = t->diff(o.s, r.s); if (o.type == 1 && std::fabs(u) < sl[j].L + 1.6f && std::fabs(mid(j, u) - x) < sl[j].W + .28f) return true; }
    return false;
  };
  auto way = [&](int i, F a, F q) { // 車 i の横(q: 左 = -1・右 = 1)を、通り抜けられるか。車の長さの間でいちばん狭い所で見る。ほかの車がふさいでいてもだめ
    const Mover& m = mv[i];
    const F x = q * (sl[i].W + .36f);
    for (int k = -1; k <= 1; k++) { F l, g, u = k * (sl[i].L + .4f), z = mid(i, u) + x; t->edge(r.s + a + u, .38f, l, g); if (z < l || z > g) return false; }
    for (int j = 0; j < nmv; j++) { const Mover& o = mv[j]; F u = t->diff(o.s, m.s); if (j != i && o.type == 1 && std::fabs(u) < sl[i].L + sl[j].L + .6f && std::fabs(mid(j, u) - m.d - x) < sl[j].W + .3f) return false; }
    return true;
  };
  for (int i = 0; i < nmv; i++) { // 人には、当たらない: 近づいたら、手前で横へよけて通る(無敵の間・転んですべっている間は、車も)
    Mover& m = mv[i];
    F a = t->diff(r.s, m.s), b = mid(i, -a) - r.d, cl = r.v - m.v;
    bool car = m.type == 1;
    if (m.type == 4 || (car && !(ghost && a > m.hl))) continue; // 落ちてくる物の当たりは、画面側(js/hazard.js)が決める
    F ha = car ? sl[i].L + .85f : .8f, w = car ? sl[i].W + .45f : .98f, wm = car ? sl[i].W + .3f : .62f; // 前後の半分・あけたい幅・いちばん狭くてもあける幅
    if (a < -ha - .3f || a > ha + 1.2f + std::max(0.f, cl) * .55f) continue;
    F T_ = std::max(.04f, (a - ha) / std::max(1.f, cl)), pd = r.d + clampf(latV * std::min(T_, .5f), -1.6f, 1.6f), md = r.d + b, b2 = md - pd;
    if (std::fabs(b2) >= w && (a > ha + .4f || std::fabs(b) >= w)) continue;
    F sd = std::fabs(b) > .25f ? (b > 0 ? -1.f : 1.f) : (b2 > 0 ? -1.f : 1.f);
    F l2, h2;
    t->edge(r.s + std::max(0.f, a), .38f, l2, h2), l2 = std::max(lo, l2), h2 = std::min(hi, h2); // 相手の横を通るときの、道の限り
    auto shut = [&](F q) { F x = md + q * wm; return x < l2 || x > h2 || body(x); }; // そちら側は、柵や車でふさがっているか
    if (shut(sd)) {
      if (!shut(-sd)) sd = -sd;
      else if (a > ha - .2f && r.jam >= 0) { r.v = std::min(r.v, std::max(0.f, m.v + (a - ha - .35f) * 3)), pin |= r.v < 1; m.hit = std::max(m.hit, 1.f); continue; } // どちらも通れない: 後ろで待つ
    }
    F mx = std::min(15.f, 4 + std::fabs(r.v) * .6f); // 止まっているときに、横へすべって見えないように
    dd += clampf((clampf(md + sd * w, l2, h2) - pd) / T_, -mx, mx) * h;
    if (a < ha + 2) m.hit = std::max(m.hit, 1.f), r.v = damp(r.v, std::min(r.v, 15.f), 1.2f, h);
  }
  for (int i = 0; i < nmv; i++) { // 車は、かたい箱: 中へは入れない
    Mover& m = mv[i];
    if (m.type != 1) continue;
    const F a0 = t->diff(r.s, m.s);
    if (std::fabs(a0) > m.hl + m.hw + 13) continue;
    // 道の上の場所(道のりと横)で比べると、きつい角の内側では長さがちぢみ、ななめの車もはみ出す。車の向きの箱で、本当の長さで見る
    const Box B = boxOf(r, m, dd);
    const V3 fw = fwdOf(yaw);
    const F hl = B.hl, a = B.a, b = B.b, c = B.c, T = sl[i].T, cl = r.v - m.v, L = hl + .85f, W = B.hw + .32f, pa = (L - std::fabs(a)) / c, pb = (W - std::fabs(b)) / c;
    const F sg = b > 0 ? -1.f : 1.f, vn = std::max(0.f, -sg * (latV * c + r.v * dot(fwdOf(r.dir), fw) * dot(fw, B.w))); // 車のどちら側にいるか(右 = 1)・車へ寄っていく速さ
    // 車と柵の間のあき(体の幅を引いた残り)。いまの所と、車の横を抜けきる所
    auto gap = [&](F ahead) { F l, g; t->edge(r.s + ahead, .38f, l, g); const F q = m.d + T * clampf(ahead - a0, -hl, hl); return sg > 0 ? g - q - W / c : q - W / c - l; };
    if (r.state != RS_RUN && pb <= 0 && pb > -.5f && pa > 0 && gap(0) > .1f) dd += sg * std::min(pb + .5f, 6.5f * h); // くるくる回っている・転んでいる自転車: 前輪や後輪が車に当たらない所まで、ずれる
    if (pb <= 0 && !ghost && m.v > -1 && cl > -.5f && pb > -1.6f && a > -hl * .3f && a < L + 9) { // この先で柵が寄ってきて、車との間がふさがる: その手前で止まれるように、ブレーキ
      const F c1 = std::max(cl, 1.f); F t1 = std::min(1.3f, (a + L) / c1); bool shy = false;
      for (int k = 0; k <= 6; k++) {
        F T_ = std::max(0.f, a - L) / c1 + (t1 - std::max(0.f, a - L) / c1) * k / 6;
        if (T_ < t1 && gap(std::max(r.v, c1) * T_) < -.05f) { r.v = std::max(r.v - 60 * h, std::min(r.v, std::max(0.f, m.v) + std::sqrt(80 * std::max(0.f, c1 * T_ - .4f)))), shy = true; break; }
      }
      if (shy && r.v < 6 && way(i, a0, -sg)) dd -= sg * 3 * h, pin |= r.v < 2; // 止まったら、空いている反対側へ回る
    }
    if (pa <= -.45f || pb <= 0 || (pa <= 0 && (r.v > 6 || cl < -.5f))) continue;
    m.hit = std::max(m.hit, 1.f);
    if (r.v < 2) pin = true;
    if (r.jam < 0) continue;
    bool side = pb < .30f || pb < pa * .6f || ghost, past = a < -hl * .3f, shut = gap(0) < -.06f || (!past && gap(r.v * (cl > 1 ? std::min(1.f, (a + L) / cl) : 1.f)) < -.1f);
    const F gv = std::min(14.f, 6 + .4f * std::fabs(r.v)); // 無敵の間に、横へよける速さ(止まりかけのときに、横へ飛んで見えないように)
    if (pa > 0 && ghost && shut && way(i, a0, -sg)) dd -= sg * gv * h; // 無敵なのに、はさまっている: 空いている反対側へ抜ける
    else if (pa > 0 && side && !shut) { // 横からこする: 外へ押し出し、横腹にそって進む
      dd += sg * std::min(pb, ((ghost ? gv : 9.f) + vn) * h), r.v *= 1 - .6f * h;
      if (vn > 0) {
        F k = dot(r.kick, rr), q = wrapA(r.dir - B.uy);
        if (k * sg < 0) r.kick -= rr * k;
        if (q * sg > 0 && std::fabs(q) < 1.4f) r.dir = wrapA(r.dir - q * std::min(1.f, 9 * h));
        if (vn > 2.5f && r.bumpT <= 0) r.kick += rr * (sg * std::min(3.f, vn * .3f));
      }
      if (r.bumpT <= 0) r.bumpT = .35f, event(EV_BUMP, r.id, r.p, 100, i, 2);
    } else if (side && pa > 1) { // 柵と車にはさまれた(はさまれそう)。車より遅く(前のほうまで来ていれば、速く)なって、前後へ抜ける
      F ex = past ? 1.f : -1.f;
      dd += sg * std::min(pb, 9 * h);
      if (ex < 0) r.v = std::max(r.v - 60 * h, std::min(r.v, std::max(m.v < 0 ? 3.f : 0.f, m.v - 5)));
      if (ex > 0 || r.v < 1) r.p += fw * (ex * std::min(pa, 5 * h));
      if (r.bumpT <= 0) r.bumpT = .35f, event(EV_BUMP, r.id, r.p, 100, i, 2);
    } else { // 前・後ろからぶつかる(side: せまいすき間へ入ろうとして、角に当たっただけ。転ばない)
      if (pa > 0 && !side && cl * sgn(a) > 5 && hit(r, cl * sgn(a) > 16, -1, 100)) m.hit = 2;
      if (r.v < 6) { // 止まったら、通り抜けられる側へずれて、また走り出せるように(曲がろうとしている側が空いていれば、そちらへ)
        const F go = r.lane - r.d, near_ = b > 0 ? -1.f : 1.f, st = r.stuckT > .4f && std::fabs(go) > .3f ? sgn(go) : std::fabs(r.st) > .3f ? sgn(r.st) : near_;
        F sd = way(i, a0, st) ? st : way(i, a0, -st) ? -st : 0;
        dd += sd * (r.stuckT > .4f ? 3.6f : 2.8f) * h;
      }
      F q = (a > 0 ? -1.f : 1.f) * std::max(0.f, pa);
      r.p += fw * (q * std::min(1.f, 20 * h));
      if (a > 0 && pa > 0) r.v = std::min(r.v, std::max(-1.f, m.v * .8f));
    }
  }
  // 動けないまま 1.6秒たったら、少しの間だけ点滅して、通り抜ける
  if (r.jam < 0) r.jam = std::min(0.f, r.jam + h), r.inv = std::max(r.inv, .25f);
  else if (!pin) r.jam = std::max(0.f, r.jam - 2 * h);
  else if (r.state == RS_RUN && (r.jam += h) > 1.6f) r.jam = -1.4f;
  if (dd != 0) {
    F to = dd > 0 ? std::min(r.d + dd, std::max(hi, r.d)) : std::max(r.d + dd, std::min(lo, r.d)), q = to - r.d; // 押すのは柵まで(柵に当たったかどうかは、walls が決める)
    r.p += rr * q, r.d = to;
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
  // 車 m を抜いている間に通る所の、左右の限り(いちばん狭い所。g: 柵からのすき間)
  auto path = [&](const Mover& m, F a, F g, F& l, F& h) {
    F c = std::max(1.5f, v - m.v), t0 = std::max(0.f, (a - m.hl - 1) / c), t1 = std::min((a + m.hl + 1) / c, t0 + 1.5f);
    l = -1e9f, h = 1e9f;
    for (int k = 0; k <= 5; k++) { const Smp& q = t->at(r.s + v * mix(t0, t1, k / 5.f)); l = std::max(l, Track::lo(q, g)), h = std::min(h, Track::hi(q, g)); }
  };
  for (int pass = 0; pass < 2; pass++)
    for (int i = 0; i < nmv; i++) {
      const Mover& m = mv[i];
      if (m.type == 4 && ((int)m.pad >> r.id & 1)) continue; // この人は、落ちてくる物の しるし を見落としている
      F a = t->diff(r.s, m.s), cl = std::max(1.f, v - m.v);
      if (a < -m.hl - 1.2f || a > 8 + cl * 1.6f) continue;
      F need = m.hw + (m.type == 1 ? 1.0f : m.type == 4 ? .55f : .95f), L = m.d - need, R_ = m.d + need;
      bool car = m.type == 1;
      F pl = -1e9f, ph = 1e9f;
      if (car) path(m, a, .5f, pl, ph);
      if ((want <= L && L > pl) || (want >= R_ && R_ < ph)) { if ((r.d - m.d) * (want - m.d) > 0 || a > 12) continue; } // もう、よけた側にいる
      bool okL = L > std::max(lo, pl) && !(car && shut(L, m)), okR = R_ < std::min(hi, ph) && !(car && shut(R_, m));
      if (okL && okR) want = std::fabs(L - r.d) < std::fabs(R_ - r.d) ? L : R_;
      else if (okL) want = L;
      else if (okR) want = R_;
      else if (car) { // ゆったりとは抜けられない: 体の幅だけ空いていれば、ゆっくり抜ける。それも無理なら、後ろにつく
        F n2 = m.hw + .5f, l2, h2;
        path(m, a, .42f, l2, h2);
        F xl = (l2 + m.d - n2) * .5f, xr = (h2 + m.d + n2) * .5f;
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
