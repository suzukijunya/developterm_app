// 空中の技: ジャンプ台から飛んだら、車体を自分で回す(前後に回る・横に回る・寝かせる)。着地のときに向きがずれていたら、そのまま転ぶ
#include "sim.h"

static const V3 TC(0, .78f, 0);              // 回るまん中(乗り手のおなかのあたり。自転車の座標: x 左・y 上・z 前)
static const F W_MAX = 7.8f;                 // 回るいちばんの速さ(rad/s)。止まった所から1回転するのに、約0.95秒
static const F SAFE[3] = {.66f, .74f, .60f}; // 着地してよいずれ(rad。前後・横・寝かせ)
static const F TOL[3] = {1.25f, 1.f, .88f};  // つよさごとの、その広さ

// 自転車の向き(技の回りは入れない)。yaw: 足す向き
M4 Sim::frameOf(const Racer& r, F yaw, F lean) const {
  F a = r.dir + r.body + yaw;
  V3 f = fwdOf(a) * std::cos(r.pitch) + V3(0, std::sin(r.pitch), 0), up = r.air ? norm(V3(0, 1, 0) - f * f.y) : norm(r.n - f * dot(r.n, f));
  M4 B;
  B.z = f, B.y = up, B.x = cross(up, f), B.p = r.p;
  return B * mRZ(lean);
}
// 技の回り: 横の回り → 前後の回り → 寝かせ
M4 Sim::trickM(const Racer& r) const {
  if (r.aF == 0 && r.aS == 0 && r.aR == 0) return M4();
  return mT(TC) * mRY(r.aS + r.aR * .28f) * mRX(-r.aF) * mRZ(r.aR) * mT(-TC);
}
// 転んでいる間: 自転車と、投げ出された乗り手は、べつべつに転がる
static const V3 KC(0, .50f, 0), RC(0, 1.04f, -.11f); // それぞれの、回るまん中(自転車の座標。乗り手は、乗っているときの場所)
M4 Sim::crashM(const Racer& r) const { // 自転車の置き場所
  M4 W = r.att;
  W.p = V3(r.p.x, r.cy, r.p.z) - W.dir(KC);
  return W;
}
M4 Sim::riderM(const Racer& r) const { // 乗り手の置き場所(乗り手だけを乗せた、見えない自転車の置き場所として返す)
  M4 W = r.bat;
  W.p = V3(r.p.x, r.by, r.p.z) + fwdOf(r.dir) * r.bz + rightOf(r.dir) * r.bx - W.dir(RC);
  return W;
}

// 自転車と体の、地面に当たる所
static const V3 WHEEL[2] = {V3(0, .335f, .50f), V3(0, .335f, -.50f)};
static const V3 BODY[] = {
  {.22f, .93f, .50f}, {-.22f, .93f, .50f},   // ハンドルのはし・手
  {.20f, .17f, .12f}, {-.20f, .17f, -.12f},  // ペダルと足
  {.21f, .62f, .16f}, {-.21f, .62f, .16f},   // ひざ
  {.19f, .98f, -.22f}, {-.19f, .98f, -.22f}, // 腰
  {.25f, 1.32f, .16f}, {-.25f, 1.32f, .16f}, // 肩
  {.30f, 1.08f, .30f}, {-.30f, 1.08f, .30f}, // ひじ
  {0, 1.40f, -.02f},                         // 背中
  {.10f, 1.60f, .34f}, {-.10f, 1.60f, .34f}, {0, 1.74f, .30f}, // 頭
};
// 転んでいる間の、自転車(車輪のほか)と、力のぬけた乗り手の、地面に当たる所
static const V3 BIKE[] = {{.21f, .93f, .50f}, {-.21f, .93f, .50f}, {.21f, .74f, .46f}, {-.21f, .74f, .46f}, {.15f, .17f, .12f}, {-.15f, .17f, -.12f}, {0, .98f, -.30f}, {0, .97f, -.10f}, {-.06f, .30f, -.50f}};
static const V3 MAN[] = {
  {0, 1.68f, .40f}, {.08f, 1.58f, .33f}, {-.08f, 1.58f, .33f}, {0, 1.62f, .22f}, // 頭
  {.19f, 1.34f, .17f}, {-.19f, 1.34f, .17f}, {0, 1.30f, .03f}, {0, 1.18f, .17f}, // 肩・背中・むね
  {.14f, .96f, -.18f}, {-.14f, .96f, -.18f}, {0, 1.03f, -.26f}, {0, .99f, -.02f}, // 腰・おしり・おなか
  {.12f, .64f, -.42f}, {-.12f, .64f, -.42f}, {.13f, .44f, -.69f}, {-.13f, .44f, -.69f}, // ひざ・足
};
// W で置いたとき、いちばん低い所は、地面(P を通る、向き n の面)から何m上か
F Sim::lowest(const M4& W, V3 P, V3 n, bool body) {
  F lo = 1e9f, k = dot(W.x, n), rim = .335f * std::sqrt(std::max(0.f, 1 - k * k));
  for (const V3& c : WHEEL) lo = std::min(lo, dot(W.pt(c) - P, n) - rim);
  if (body) for (const V3& c : BODY) lo = std::min(lo, dot(W.pt(c) - P, n) - .05f);
  return lo;
}

// ---- 飛んでいる間 ----
F Sim::airLeft(const Racer& r) const { // 着地まで、あと何秒か
  F v = std::max(6.f, r.v), T0 = 0, y = r.p.y, vy = r.vy, d = r.d;
  if (r.leap) { // 大ジャンプ: 飛ぶ線の終わりまで
    F a = 0;
    while (a < 260 && (t->at(r.s + a).fl & FL_GAP)) a += 2;
    T0 = a / v, y = t->baseY(r.s + a, d) + r.lift * .5f, vy = (t->baseY(r.s + a, d) - t->baseY(r.s + a - 4, d)) / 4 * v;
  }
  F T = T0 + .3f;
  for (int i = 0; i < 4; i++) {
    F D = vy * vy + 2 * FLY_G * (y - t->baseY(r.s + v * T, d));
    T = T0 + (vy + std::sqrt(std::max(0.f, D))) / FLY_G;
  }
  return std::max(0.f, T);
}
void Sim::takeoff(Racer& r) { // 台(か、大ジャンプのふち)から飛んだ
  r.dd = 0, r.charge = 0, r.tier = 0, r.wantDrift = false;
  r.aF = r.aS = r.aR = r.wF = r.wS = r.wR = 0, r.nF = r.nS = r.nR = 0, r.lane = r.d, r.res = 0;
  // 飛ぶ前から曲がったり こいだりするために押していた向きは、いちど放すまで技にしない(台に乗ってから押した分は、すぐ技になる)
  r.mute = 0;
  const F early[5] = {r.onT + .4f, r.onT + 1.2f, r.onT + .12f, r.onT + .12f, r.onT + .25f};
  if (!r.ai && !demo) for (int i = 0; i < 5; i++) if (r.kT[i] > early[i]) r.mute |= 1 << i;
  event(EV_FLY, r.id, r.p, r.rampKind);
  // 相手: どの技を、何回まわすか
  F T = r.left = airLeft(r);
  r.tF = r.tS = 0, r.tR = 0;
  if (rng.f() > .50f + .20f * cls) return;
  int n = T > 2.5f ? 1 + (rng.f() < .35f + .2f * cls) : T > 1.02f ? 1 : 0, k = n ? rng.i(100) : 90;
  F miss = !r.fin && rng.f() < (cls == 0 ? .12f : cls == 1 ? .09f : .06f) ? rng.r(2.0f, 2.9f) * (rng.f() < .5f ? -1.f : 1.f) : 0, sg = rng.f() < .5f ? -1.f : 1.f;
  if (k < 45) r.tF = TAU * n + miss;                                   // 後ろへ回る
  else if (k < 58) r.tF = -TAU * n + miss;                             // 前へ回る
  else if (k < 82) r.tS = sg * (TAU * n + miss);                       // 横へ回る
  else if (k < 88 && cls) r.tF = TAU, r.tS = sg * (TAU + miss);        // 後ろと横を、いっしょに
  else r.tR = std::max(.35f, T - .62f + (miss != 0 ? .5f : 0));        // 寝かせる(この秒数まで)
}
// 相手の、空中の操作
void Sim::thinkAir(const Racer& r, Input& q) const {
  auto go = [](F a, F to) { return to == 0 ? 0.f : (to - a) * sgn(to) > 1.0f ? sgn(to) : 0.f; }; // 少し手前で放すと、ちょうど起きる
  F f = go(r.aF, r.tF), s = go(r.aS, r.tS);
  q.btn &= ~(B_BRAKE | B_DRIFT | B_BACK | B_UP), q.steer = -s;
  if (f > 0) q.btn |= B_BACK;
  if (f < 0) q.btn |= B_UP;
  if (r.airT < r.tR) q.btn |= B_DRIFT;
}
// 車体を回す
void Sim::tricks(Racer& r, const Input& q, F h) {
  bool K[5] = {(q.btn & (B_UP | B_FWD)) != 0, (q.btn & B_BACK) != 0, q.steer < -.35f, q.steer > .35f, (q.btn & B_DRIFT) != 0};
  for (int i = 0; i < 5; i++) {
    r.kT[i] = K[i] ? r.kT[i] + h : 0;
    if (!K[i]) r.mute &= ~(1 << i);
    K[i] = K[i] && !(r.mute >> i & 1);
  }
  r.left = r.fly && r.air ? airLeft(r) : 0;
  if (!r.fly || !r.air || r.state != RS_RUN || r.train > 0) { // 地面の上・やられている間: 残ったずれを、なくす
    if (r.aF != 0 || r.aS != 0 || r.aR != 0) {
      F k = r.air ? 7.f : 11.f;
      r.aF = damp(wrapA(r.aF), 0, k, h), r.aS = damp(wrapA(r.aS), 0, k, h), r.aR = damp(r.aR, 0, k, h), r.wF = r.wS = r.wR = 0;
      if (std::fabs(r.aF) + std::fabs(r.aS) + std::fabs(r.aR) < .002f) r.aF = r.aS = r.aR = 0;
    }
    r.aimV = 0;
    return;
  }
  aim(r, h);
  // 押している間は速くなり、放すと止まる。起きた向きから75度までで放せば、ひとりでにまっすぐに戻る(回っている途中で放してよいのは、約0.3秒の間)
  auto spin = [&](F& a, F& w, F in) {
    if (in != 0) w = approach(w, in * W_MAX, (w * in < 0 ? 48.f : 27.f) * h);
    else {
      F e = wrapA(a);
      if (std::fabs(e) < 1.3f) w += (-42 * e - 13.6f * w) * h;
      else w = damp(w, 0, 8, h);
    }
    F a0 = std::fabs(a);
    a += w * h;
    return (int)(std::fabs(a) / TAU + .06f) > (int)(a0 / TAU + .06f); // 1回転し終えた
  };
  F iF = (K[1] ? 1.f : 0.f) - (K[0] ? 1.f : 0.f), iS = K[2] || K[3] ? -clampf(q.steer * 1.1f, -1, 1) : 0;
  F wF = r.wF, wS = r.wS;
  bool cF = spin(r.aF, r.wF, iF), cS = spin(r.aS, r.wS, iS);
  auto began = [](F w0, F w) { return std::fabs(w0) < 3.2f && std::fabs(w) >= 3.2f; };
  if (began(wF, r.wF)) event(EV_TRICK, r.id, r.p, r.wF > 0 ? 1 : 2, 0);
  if (began(wS, r.wS)) event(EV_TRICK, r.id, r.p, r.wS > 0 ? 3 : 4, 0);
  if (cF) event(EV_TRICK, r.id, r.p, r.aF > 0 ? 1 : 2, (int)(std::fabs(r.aF) / TAU + .06f));
  if (cS) event(EV_TRICK, r.id, r.p, r.aS > 0 ? 3 : 4, (int)(std::fabs(r.aS) / TAU + .06f));
  // 寝かせる(ウィップ): 押している間だけ、横に倒す
  if (K[4] && r.sR == 0) r.sR = q.steer < -.35f ? -1 : q.steer > .35f ? 1 : r.aS > .5f ? -1 : r.aS < -.5f ? 1 : r.d > 0 ? -1 : 1, event(EV_TRICK, r.id, r.p, 5, 0);
  F to = K[4] ? r.sR * 1.30f : 0;
  r.wR += ((to - r.aR) * 110 - 21 * r.wR) * h, r.aR += r.wR * h;
  if (K[4] && std::fabs(r.aR) > .95f) r.whip = true;
  if (!K[4] && std::fabs(r.aR) < .45f) { r.sR = 0; if (r.whip) r.whip = false, r.nR++; }
  r.nF = (int)std::lround(r.aF / TAU), r.nS = (int)std::lround(r.aS / TAU);
}
// 着地する所(道のり s・横 x・T 秒後)が、車や人・転んでいる選手で、どれくらいふさがっているか(0 = 空いている)
F Sim::shutAt(const Racer& r, F s, F x, F T) const {
  F c = 0;
  auto add = [&](F ms, F md, F v, F hl, F w) {
    F a = t->diff(s, ms + v * T), b = std::fabs(md - x);
    if (b < w && a > -hl - 1.6f && a < hl + 2.5f + std::max(0.f, r.v - v) * .3f) c = std::max(c, w - b);
  };
  for (int i = 0; i < nmv; i++) if (mv[i].type != 4) add(mv[i].s, mv[i].d, mv[i].v, mv[i].hl, mv[i].hw + (mv[i].type == 1 ? 1.f : .95f));
  for (const Racer& o : R) if (o.state == RS_CRASH && o.id != r.id) add(o.s + o.v * std::min(T, .6f), o.d, 0, .9f, 1.3f), add(o.s + o.v * std::min(T, .6f) + o.bz, o.d + o.bx, 0, .9f, 1.2f);
  return c;
}
// 飛んでいる間: 着地する所がふさがっていたら、空いている側へ、なめらかにずれる
void Sim::aim(Racer& r, F h) {
  F to = 0;
  if (r.left > .04f && r.left < 2.2f) {
    F s = r.s + r.v * r.left;
    if (shutAt(r, s, r.d, r.left) > 0) {
      const Smp& e = t->at(s);
      F lo = t->loop ? .9f - e.hw : Track::lo(e, .7f), hi = t->loop ? e.hw - .9f : Track::hi(e, .7f), best = r.d, bc = 1e9f;
      for (int i = -18; i <= 18; i++) {
        F x = r.d + i * .3f, c = std::fabs(x - r.d);
        if (i && (x < lo || x > hi)) continue;
        c += shutAt(r, s, x, r.left) * 30;
        if (c < bc) bc = c, best = x;
      }
      to = clampf((best - r.d) / std::max(.12f, r.left - .08f), -5.f, 5.f);
    }
  }
  r.aimV = damp(r.aimV, to, 9, h);
  if (std::fabs(r.aimV) < .02f) return;
  V3 rt = rightOf(t->yawAt(r.s));
  r.p.x += rt.x * r.aimV * h, r.p.z += rt.z * r.aimV * h, r.lane = r.d + r.aimV * h;
}
// いまの向きで着地したら、どれくらいずれているか(1 をこえると転ぶ)
F Sim::safeOf(int k) const { return SAFE[k] * TOL[cls]; }
F Sim::badness(const Racer& r, int* why) const {
  F e[3] = {std::fabs(wrapA(r.aF)) / safeOf(0), std::fabs(wrapA(r.aS)) / safeOf(1), std::fabs(r.aR) / safeOf(2)};
  int m = e[0] >= e[1] && e[0] >= e[2] ? 0 : e[1] >= e[2] ? 1 : 2;
  if (why) *why = m;
  return e[m];
}
// 画面の「はなす!」の合図: もう1回まわる時間がないとき、起きた向きの少し手前から出す(見てから放すまでの0.2秒を、見こんである)
int Sim::cueOf(const Racer& r) const {
  auto near = [&](F a, F w) { F e = wrapA(a) * sgn(w); return std::fabs(w) > 4 && e > -1.7f && e < .3f && r.left < 1.2f; };
  return (r.kT[0] + r.kT[1] > 0 && near(r.aF, r.wF) ? 1 : 0) | (r.kT[2] + r.kT[3] > 0 && near(r.aS, r.wS) ? 2 : 0) | (r.kT[4] > 0 && std::fabs(r.aR) > .5f && r.left < .55f ? 4 : 0);
}
// 着地。技が決まれば加速、ずれていれば転ぶ。転んだら true
bool Sim::touchdown(Racer& r) {
  int why = 0;
  F bad = badness(r, &why);
  if (bad >= 1 && r.star <= 0 && r.train <= 0) { crash(r, why); return true; }
  int f = std::abs(r.nF), s = std::abs(r.nS), w = r.nR + (r.whip ? 1 : 0);
  F pts = f + .9f * s + .55f * std::min(2, w) + (f && s ? .3f : 0);
  if (pts > 0) {
    bool best = bad < .40f;
    boost(r, std::min(2.4f, (.55f + .42f * pts) * (best ? 1.3f : .95f)), std::min(1.40f, 1.23f + .035f * pts + (best ? .02f : 0)), 2);
    r.res = best ? 2 : 1, r.resT = 0;
    event(EV_STICK, r.id, r.p, best ? 2 : 1, (int)std::lround(pts * 10));
    int c = best ? 0xffe070 : 0x7ae8ff;
    for (int i = 0; i < (best ? 26 : 12); i++) { F a = rng.r(0, TAU), k = rng.r(1.5f, 5); part(i & 1 ? 4 : 1, r.p + V3(0, .15f, 0), V3(std::cos(a) * k, rng.r(.6f, 3.4f), std::sin(a) * k) + fwdOf(r.dir) * (r.v * .8f), rng.r(.3f, .6f), i & 1 ? .06f : .03f, c); }
  }
  return false;
}

// ---- 転ぶ ----
void Sim::crash(Racer& r, int why) {
  M4 Y = frameOf(r, 0, r.lean) * mRY(r.aS), W = frameOf(r, 0, r.lean) * trickM(r);
  V3 c = W.pt(KC), q = W.pt(RC) - c, f = fwdOf(r.dir), rt = rightOf(r.dir);
  r.cw = Y.y * r.wS - Y.x * r.wF + W.z * r.wR;
  r.p.x = c.x, r.p.z = c.z, r.cy = c.y, r.att = W, r.att.p = V3();
  // 乗り手は、そのままの勢いで、自転車から投げ出される。前のめりなら、ハンドルをこえて前へ
  F nose = sat(-W.z.y * 1.3f), side = dot(W.y, rt);
  V3 u = cross(r.cw, q);
  r.bat = r.att, r.bx = dot(q, rt), r.bz = dot(q, f), r.by = c.y + q.y, r.limp = 0;
  r.bvz = clampf(dot(u, f) * .6f + 1.5f + 2.2f * nose, -.6f, 4.4f), r.bvx = clampf(dot(u, rt) * .6f + side * 2.4f + rng.r(-.7f, .7f), -2.4f, 2.4f);
  r.bvy = clampf(r.vy * .30f + u.y * .5f + 1.6f + 3.2f * nose, -5, 4.2f);
  r.bcw = r.cw * .6f + Y.x * (2.2f + 3.2f * nose) + W.y * rng.r(-1.6f, 1.6f) + W.z * (rng.r(-1.4f, 1.4f) + side * 2);
  r.state = RS_CRASH, r.stT = 0, r.hitBy = -1, r.boostT = 0, r.boostK = 1, r.dd = 0, r.charge = 0, r.tier = 0, r.upK = 0, r.thudT = 0;
  r.fly = false, r.aF = r.aS = r.aR = r.wF = r.wS = r.wR = 0, r.res = 3, r.resT = 0, r.whip = false, r.sR = 0;
  if (r.trail) r.trail = 0;
  int lost = std::min(3, r.coins);
  r.coins -= lost;
  event(EV_CRASH, r.id, r.p, why, 0, -r.vy);
  for (int i = 0; i < lost * 4; i++) part(1, r.p + V3(0, .9f, 0), V3(rng.r(-4, 4), rng.r(3, 7), rng.r(-4, 4)) + f * (r.v * .5f), .7f, .05f, 0xffcf40);
  if (r.id == 0) cam.shake = std::max(cam.shake, 1.f);
}
static M4 turn(const M4& A, V3 ax, F a) { // 世界の軸 ax のまわりに a だけ回す
  F c = std::cos(a), s = std::sin(a);
  auto R = [&](V3 v) { return v * c + cross(ax, v) * s + ax * (dot(ax, v) * (1 - c)); };
  M4 m = A;
  m.y = norm(R(A.y)), m.z = R(A.z), m.z = norm(m.z - m.y * dot(m.z, m.y)), m.x = cross(m.y, m.z);
  return m;
}
static M4 slerp(const M4& A, M4 B, F k) { // 向き A から B へ、いちばん近い回り方で k だけ
  B.p = V3();
  M4 D = B * mInv(A);
  F tr = clampf((D.x.x + D.y.y + D.z.z - 1) * .5f, -1, 1);
  V3 ax(D.y.z - D.z.y, D.z.x - D.x.z, D.x.y - D.y.x);
  if (tr < -.99f) { // ちょうど反対向き
    V3 q[3] = {D.x + V3(1, 0, 0), D.y + V3(0, 1, 0), D.z + V3(0, 0, 1)};
    ax = len2(q[0]) > std::max(len2(q[1]), len2(q[2])) ? q[0] : len2(q[1]) > len2(q[2]) ? q[1] : q[2];
  }
  if (len2(ax) < 1e-12f) return k < 1 ? A : B;
  return turn(A, norm(ax), std::acos(tr) * k);
}
// 転がっている固い物: 向き・まん中・速さ・回る速さ・回りにくさ(前後・横・ねじり)の逆
struct Rag {
  M4 A; V3 C, v, w, I;
  F deep = 0, hard = 0; V3 at{};
  V3 inv(V3 q) const { return A.x * (dot(q, A.x) * I.x) + A.y * (dot(q, A.y) * I.y) + A.z * (dot(q, A.z) * I.z); }
  void spin(F h) {
    F k = len(w);
    if (k > 10) w *= 10 / k, k = 10;
    if (k > 1e-4f) A = turn(A, w * (1 / k), k * h);
  }
  // 点 q(まん中からの、体の座標)の半径 rad の玉が、地面(P を通る、向き n の面)に当たったら、はね返す・こする
  void hit(V3 q0, F rad, V3 P, V3 n, F mu) {
    V3 q = A.dir(q0) - n * rad;
    F d = dot(C + q - P, n);
    if (d > 0) return;
    V3 u = v + cross(w, q);
    F vn = dot(u, n);
    if (d < deep) deep = d, at = C + q;
    if (vn >= 0) return;
    V3 rn = cross(q, n), vt = u - n * vn;
    F j = -(vn < -2.5f ? 1.26f : 1.f) * vn / (1 + dot(rn, inv(rn))), s = len(vt);
    V3 J = n * j;
    if (s > .05f) { V3 e = vt * (1 / s), re = cross(q, e); J -= e * std::min(mu * j, s / (1 + dot(re, inv(re)))); }
    v += J, w += inv(cross(q, J)), hard = std::max(hard, -vn);
  }
  void wheel(V3 q0, V3 P, V3 n, F mu) { // 車輪: いちばん低いふち
    V3 a = A.x, u = n - a * dot(n, a);
    F l = len(u);
    if (l > .05f) hit(q0 - V3(0, dot(u, A.y), dot(u, A.z)) * (.335f / l), 0, P, n, mu);
    else hit(q0, .02f, P, n, mu);
  }
  // めりこみを戻す分(上へ)
  F lift(F h) const { return deep >= 0 ? 0 : deep < -.05f ? -deep - .05f + .05f * std::min(1.f, 25 * h) : -deep * std::min(1.f, 25 * h); }
};
// 転んでいる間: 自転車と乗り手を、べつべつの固い物として、落とす・はずませる・すべらせる。そのあと、乗り手が自転車に飛び乗って、走り出す
void Sim::tumble(Racer& r, const Ground& g, bool pit, F h) {
  const F T1 = 1.30f, T2 = .70f;
  V3 P(r.p.x, g.h, r.p.z), n = g.n, f = fwdOf(r.dir), rt = rightOf(r.dir);
  r.gn = n, r.gh = g.h;
  auto low = [&](const M4& W, const V3* q, int m, F rad) { F lo = 1e9f; for (int i = 0; i < m; i++) lo = std::min(lo, dot(W.pt(q[i]) - P, n) - rad); return lo; };
  if (r.stT > T1 && !pit) {
    if (r.upK <= 0) r.att0 = r.att, r.bat0 = r.bat, r.bx0 = r.bx, r.bz0 = r.bz, r.by0 = r.by;
    r.upK = std::min(1.f, r.upK + h / T2), r.vy = 0;
    M4 to = frameOf(r, 0, 0);
    r.att = slerp(r.att0, to, smooth(0, .62f, r.upK)); // 自転車が先に起きる
    M4 W = crashM(r);
    F y = std::min(lowest(W, P, n, false), low(W, BIKE, sizeof BIKE / sizeof *BIKE, .02f)) / std::max(.4f, n.y);
    r.cy -= y * (r.upK >= 1 ? 1 : 1 - std::exp((y < 0 ? -90 : -20) * h));
    F k = smooth(.16f, 1.f, r.upK);
    V3 q = to.dir(RC - KC);
    r.bat = slerp(r.bat0, to, k), r.bx = mix(r.bx0, dot(q, rt), k), r.bz = mix(r.bz0, dot(q, f), k), r.by = mix(r.by0, r.cy + q.y, k) + std::sin(k * PI) * .34f;
    r.limp = 1 - smooth(.22f, .9f, r.upK), r.bcw = V3();
    r.v = std::max(r.v, 5.5f * r.upK), r.p.y = std::max(g.h, r.cy - KC.y);
    if (r.upK >= 1) r.state = RS_RUN, r.inv = 1.3f, r.p.y = g.h, r.air = false, r.vy = 0, r.airT = 0, r.landT = 9, r.lean = 0, r.limp = 0;
    return;
  }
  F mu = t->dry ? .42f : .30f;
  r.limp = std::min(1.f, r.limp + h / .14f);
  // 自転車
  r.vy -= 17 * h, r.cy += r.vy * h;
  Rag b{r.att, V3(r.p.x, r.cy, r.p.z), f * r.v + V3(0, r.vy, 0), r.cw, V3(1 / .16f, 1 / .17f, 1 / .06f)};
  if (r.stT > .2f) b.w += cross(b.A.x * (dot(b.A.x, n) < 0 ? -1.f : 1.f), n) * (13 * h); // 自転車は、ひとりでは立っていられない(横に倒れる)
  b.spin(h);
  // 乗り手(前と横の進み方は、自転車からのずれとして動かす。はなれすぎないように、だんだん同じ速さになる)
  r.bvy -= 17 * h, r.by += r.bvy * h, r.bx += r.bvx * h, r.bz += r.bvz * h, r.bvx *= std::exp(-1.7f * h), r.bvz *= std::exp(-1.7f * h);
  F D = std::sqrt(r.bx * r.bx + r.bz * r.bz); // 自転車と重なったままにしない
  if (D < 1.45f) { F q = (1.45f - D) * 16 * h, sd = r.bvx < 0 ? -1.f : 1.f; r.bvx += (D > .15f ? r.bx / D : 0) * q + sd * q * .7f, r.bvz += (D > .15f ? r.bz / D : 1) * q; }
  const Smp& e = t->s[r.idx];
  F lo = (e.fl & FL_WALL_L ? Track::lo(e, .5f) : -1e9f) - r.d, hi = (e.fl & FL_WALL_R ? Track::hi(e, .5f) : 1e9f) - r.d;
  lo = std::min(lo, 0.f), hi = std::max(hi, 0.f);
  if ((r.bx < lo && r.bvx < 0) || (r.bx > hi && r.bvx > 0)) r.bvx *= -.35f; // 柵の外へは出ない
  for (int i = 0; i < nmv; i++) { // 投げ出された乗り手が、街の車や人に重ならないように、横へよける(相手は止まる)
    Mover& o = mv[i];
    if (o.type == 4) continue;
    F a = t->diff(r.s + r.bz, o.s), b = o.d - r.d - r.bx, w = o.hw + .75f;
    if (std::fabs(a) > o.hl + 2.2f || std::fabs(b) > w + .4f) continue;
    o.hit = std::max(o.hit, 1.f);
    if (std::fabs(a) > o.hl + 1.3f || std::fabs(b) > w) continue;
    F sd = b > 0 ? -1.f : 1.f, x = o.d + sd * w - r.d;
    if (x < lo || x > hi) sd = -sd;
    r.bx += sd * std::min(w + (sd * b > 0 ? std::fabs(b) : -std::fabs(b)), 7 * h);
  }
  r.bx = clampf(r.bx, lo, hi);
  Rag m{r.bat, V3(r.p.x, r.by, r.p.z) + f * r.bz + rt * r.bx, f * (r.v + r.bvz) + rt * r.bvx + V3(0, r.bvy, 0), r.bcw, V3(1 / .17f, 1 / .11f, 1 / .11f)};
  m.spin(h);
  if (!pit) for (int k = 0; k < 2; k++) {
    for (const V3& q : WHEEL) b.wheel(q - KC, P, n, mu);
    for (const V3& q : BIKE) b.hit(q - KC, .02f, P, n, mu);
    for (const V3& q : MAN) m.hit(q - RC, .06f, P, n, mu * 1.25f);
  }
  r.att = b.A, r.cw = b.w, r.vy = std::min(b.v.y, 4.5f), r.v = std::max(0.f, r.v + (dot(b.v, f) - r.v) * .8f), r.cy += b.lift(h);
  r.bat = m.A, r.bcw = m.w, r.bvy = std::min(m.v.y, 4.5f), r.by += m.lift(h);
  r.cw *= std::exp((b.deep < 0 ? -2.0f : -.4f) * h), r.bcw *= std::exp((m.deep < 0 ? -2.4f : -.4f) * h);
  F hard = std::max(b.hard, m.hard);
  if (hard > 2.2f && r.thudT <= 0) {
    r.thudT = .13f, event(EV_THUD, r.id, b.hard > m.hard ? b.at : m.at, t->dry ? 0 : 1, b.hard > m.hard, hard);
    if (r.id == 0) cam.shake = std::max(cam.shake, sat(hard / 9) * .8f);
  }
  V3 mv = f * r.v;
  if (b.deep < 0 && r.v > 3 && rng.f() < h * 90) for (int i = 0; i < 2; i++) part(1, b.at, mv * rng.r(.3f, .7f) + V3(rng.r(-2, 2), rng.r(.5f, 3.4f), rng.r(-2, 2)), rng.r(.18f, .45f), .026f, i ? 0xffe2a0 : 0xffb050); // 自転車がこすれる火花
  for (int i = 0; i < 2; i++) { // けむり・水しぶき
    const Rag& q = i ? m : b;
    if (q.deep >= 0 || r.v < 3 || rng.f() > h * 60) continue;
    if (t->dry) part(2, q.at + V3(0, .08f, 0), mv * .25f + V3(rng.r(-.7f, .7f), rng.r(.2f, .9f), rng.r(-.7f, .7f)), rng.r(.5f, .9f), .18f, 0xb4b0aa, 60);
    else part(0, q.at, mv * .45f + V3(rng.r(-2.4f, 2.4f), rng.r(.8f, 3), rng.r(-2.4f, 2.4f)), rng.r(.3f, .6f), rng.r(.04f, .09f), 0xcfe0ff, 150);
  }
  r.thudT -= h, r.v = damp(r.v, 0, .85f, h);
  r.p.y = pit ? r.cy - KC.y : std::max(g.h, r.cy - KC.y), r.air = r.p.y > g.h + .02f;
}
