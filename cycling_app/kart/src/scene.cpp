// 1コマぶんの絵の中身をまとめる
#include "scene.h"

V3 hexc(int c) { auto f = [](int v) { return std::pow(v / 255.f, 2.2f); }; return V3(f(c >> 16 & 255), f(c >> 8 & 255), f(c & 255)); }
// 選手ごとの色: 車体・2つめ・光
const Look LOOKS[NR] = {
  {0xd4122a, 0xf2f2f2, 0xff3a4a, 1.f, 1, true},   // 赤
  {0xff8cc4, 0xffffff, 0xff6ac0, 1.f, 0, false},   // ピンク(白ギャルの整備士)
  {0x1f7dff, 0xffffff, 0x3aa0ff, 1.f, 1, false},   // 青
  {0xffc21a, 0x15161a, 0xffc040, 1.f, 1, true},   // 黄
  {0x22c98a, 0xf4fff8, 0x3affb0, 1.f, 0, false},   // みどり
  {0x8a4bff, 0xffe9ff, 0xa470ff, 1.f, 1, false},   // むらさき
  {0xff6a1a, 0x15161a, 0xff8a3a, 1.f, 0, true},   // だいだい
  {0xe9edf2, 0x15161a, 0xd8f0ff, 1.f, 1, false},   // 白
};

void Scene::put(int part, const M4& m, int a, int b, V3 g, F x) {
  Inst q;
  q.m[0] = m.x.x, q.m[1] = m.y.x, q.m[2] = m.z.x, q.m[3] = m.p.x, q.m[4] = m.x.y, q.m[5] = m.y.y, q.m[6] = m.z.y, q.m[7] = m.p.y, q.m[8] = m.x.z, q.m[9] = m.y.z, q.m[10] = m.z.z, q.m[11] = m.p.z;
  q.a[0] = a >> 16, q.a[1] = a >> 8, q.a[2] = a, q.a[3] = 255, q.b[0] = b >> 16, q.b[1] = b >> 8, q.b[2] = b, q.b[3] = 255;
  q.glow[0] = g.x, q.glow[1] = g.y, q.glow[2] = g.z, q.x = x;
  tmp.push_back({part, q});
}
void Scene::light(V3 p, F r, V3 c, V3 d, F in, F out) { if (nl < 14) li[nl++] = {p, r, c, in, d, out}; }

static M4 sc3(M4 m, F k) { m.x *= k, m.y *= k, m.z *= k; return m; }

void Scene::bike(Sim& S, int i, F dt) {
  Racer& r = S.R[i];
  PoseS& p = ps[i];
  const Look& L = LOOKS[r.look];
  bool snap = !p.init || dt <= 0;
  auto D = [&](F& v, F to, F rate) { v = snap ? to : damp(v, to, rate, dt); };
  // なめらかに変わる値
  F spd = r.v / 24.f;
  bool dash = r.boostT > 0 || r.star > 0 || r.train > 0, fly = r.fly && r.air && r.state == RS_RUN, down = r.state == RS_CRASH; // fly: ジャンプ台から飛んでいる
  F whirl = fly ? sat((std::fabs(r.wF) + std::fabs(r.wS)) / 6) : 0; // 回っている間は、体を小さく丸める
  D(p.tuck, r.state != RS_RUN || r.fin ? 0.f : fly ? .25f + .75f * whirl : dash ? 1.f : .45f * smooth(.75f, 1.05f, spd), 7);
  D(p.foot[0], r.dd < 0 && !r.air ? 1.f : 0.f, 11), D(p.foot[1], r.dd > 0 && !r.air ? 1.f : 0.f, 11);
  D(p.stand, r.state != RS_RUN ? .3f : fly ? mix(.95f, .42f, whirl) : r.air && r.airT > .25f ? .9f : r.pedal > .6f && !dash && spd < .55f && S.time > -.1f && !r.fin ? .85f : 0.f, 6);
  D(p.fly, fly && r.airT > .05f ? 1.f : 0.f, 10);
  D(p.cheer, r.fin && r.state == RS_RUN && r.finT + 1.2f < S.race && r.v < 17 && std::fabs(r.lean) < .24f ? 1.f : 0.f, 3.5f); // 大きく傾いている間は、ハンドルを持つ
  D(p.flail, r.state == RS_FALL || (r.state == RS_FLIP && r.stT < .95f) ? 1.f : 0.f, 14);
  D(p.arm, r.useT < .32f && !fly ? 1.f : 0.f, 20);
  D(p.turn, clampf(r.st * .6f + r.dd * .5f, -1, 1), 7);
  D(p.headY, clampf(-(r.st * .22f + r.dd * .34f), -.7f, .7f), 6); // 曲がる先を見る(左が +)
  D(p.fd, r.v < 1.2f && r.state == RS_RUN && !r.air && !r.fin && S.time < -1.15f ? 1.f : 0.f, 9); // 止まっている間は、左足を地面につく
  F sq = r.landT < .5f && !r.air ? std::sin(PI * sat(r.landT / .30f)) * std::exp(-r.landT * 4) : 0;
  D(p.sq, sq, 26);
  F dc = r.crank - p.lastCrank; p.lastCrank = r.crank;
  if (dc < 0 || dc > 2) dc = 0;
  if (fly || down) p.ck += wrapA((std::cos(p.ck) > 0 ? 0 : PI) - p.ck) * (1 - std::exp(-9 * dt)); // 空中では、ペダルを水平にして立つ
  else if (p.foot[0] + p.foot[1] < .3f) p.ck += dc; // ドリフト中は、外側の足を下にして止める
  else { F to = r.dd < 0 || p.foot[0] > p.foot[1] ? PI * .5f : -PI * .5f; p.ck += wrapA(to - p.ck) * (1 - std::exp(-12 * dt)); }
  if (p.fd > .02f) p.ck += wrapA(.55f - p.ck) * p.fd;
  D(p.sway, p.stand > .3f && !r.air ? std::sin(p.ck) * .10f * p.stand : 0, 20);
  D(p.bar, down && r.upK < .3f ? (r.id & 1 ? .62f : -.62f) : 0, 9); // 転ぶと、ハンドルが横を向く
  p.rag += dt * (1.5f + 10 * (down ? sat(len(r.bcw) / 5) : 0)); // 転がる勢いで、手足がゆれる
  p.init = true;

  // 自転車の向き
  F yaw = r.dir + r.body, lean = r.lean + p.sway * .9f + r.dd * .10f * (r.air ? 0 : 1) - .115f * smooth(0.f, 1.f, p.fd), pit = r.pitch;
  if (r.state == RS_SPIN) { F k = 1 - (1 - r.spin) * (1 - r.spin); yaw += TAU * 2 * k, lean += .22f * std::sin(PI * r.spin) * std::sin(r.stT * 9); }
  V3 f0 = fwdOf(yaw), f = f0 * std::cos(pit) + V3(0, std::sin(pit), 0), up = norm(r.n - f * dot(r.n, f));
  if (r.air) up = norm(V3(0, 1, 0) - f * f.y);
  M4 B; B.z = f, B.y = up, B.x = cross(up, f), B.p = r.p;
  M4 W = B * mRZ(lean);
  if (r.state == RS_FLIP) { F k = sat(r.stT / .95f); k = k * k * (3 - 2 * k); V3 c(0, .8f, 0); W = W * mT(c) * mRX(-TAU * k) * mT(-c); }
  M4 WR; // 乗り手の置き場所
  if (down) W = S.crashM(r), WR = S.riderM(r); // 転んでいる: 自転車と乗り手は、べつべつ
  else if (r.aF != 0 || r.aS != 0 || r.aR != 0) { // 技。着地のあと、ずれが残っている間は、車輪が道に沈まない分だけ持ち上げる
    W = W * S.trickM(r);
    if (!r.air) W.p += r.n * std::max(0.f, -Sim::lowest(W, r.p, r.n, false));
  }
  if (!down) WR = W;
  bw[i] = W;
  bk[i][0] = r.p.x, bk[i][2] = r.p.z, bk[i][3] = yaw;
  Ground g = S.t->ground(r.p + V3(0, .5f, 0), r.idx);
  bk[i][1] = g.h > -50 ? g.h : -999, bk[i][4] = std::max(0.f, r.p.y - g.h);
  V3 q = r.p - S.cam.eye;
  F dist = len(q), fr = dot(q, S.cam.f);
  vis[i] = dist < 170 && (fr > -3 || dist < 5);
  // カメラのすぐ前に来た相手は、すかす
  fade[i] = i ? 1 - smooth(1.1f, 2.5f, len(r.p + V3(0, 1.1f, 0) - S.cam.eye)) : 0;
  if (fade[i] > .97f) vis[i] = false;
  // 無敵の間(転んで起きたあと・コースへもどったあと・車にはさまれて通り抜けるとき)は、点滅する: 0.2秒ごとに、少しだけ消える
  if (r.inv > 0 && r.state == RS_RUN && S.phase == 2 && std::fmod(S.time + 100 + i * .03f, .2f) < .075f) vis[i] = false;
  if (!bikes) {
    F q[28] = {W.x.x, W.x.y, W.x.z, W.y.x, W.y.y, W.y.z, W.z.x, W.z.y, W.z.z, W.p.x, W.p.y, W.p.z, p.tuck, p.stand, p.ck, r.pedal, p.fd, p.foot[0], p.foot[1], p.cheer, r.st - r.aR * 1.6f, p.headY, S.t->baseY(r.s, r.d), vis[i] ? 1.f : 0.f, r.crank, r.wheel, (F)r.state, r.air ? r.airT : -1.f};
    std::memcpy(body[i], q, sizeof q);
    if (down) {
      Limp m(r, WR, p.rag);
      V3 hip(.09f, .958f, -.196f), sh = V3(.19f, .958f, -.196f) + m.sd * .53f, h0 = m.hand(0, sh), h1 = m.hand(1, V3(-sh.x, sh.y, sh.z)), f0_ = m.foot(0, hip), f1 = m.foot(1, V3(-hip.x, hip.y, hip.z));
      F u[28] = {WR.x.x, WR.x.y, WR.x.z, WR.y.x, WR.y.y, WR.y.z, WR.z.x, WR.z.y, WR.z.z, WR.p.x, WR.p.y, WR.p.z, r.limp, h0.x, h0.y, h0.z, h1.x, h1.y, h1.z, f0_.x, f0_.y, f0_.z, f1.x, f1.y, f1.z, m.ph, 1};
      std::memcpy(man[i], u, sizeof u);
    } else man[i][12] = man[i][26] = 0;
  }
  if (!vis[i]) return;

  // 部品
  V3 gl = hexc(L.glow) * (r.star > 0 ? 7.f : dash ? 5.0f : 1.7f);
  if (r.star > 0) { F h = S.time * 2.3f; gl = V3(.5f + .5f * std::sin(h * TAU), .5f + .5f * std::sin(h * TAU + 2.1f), .5f + .5f * std::sin(h * TAU + 4.2f)) * 9.f; }
  else if (r.dd && r.tier) { static const int C[4] = {0, 0x4fc0ff, 0xffa030, 0xff4fd0}; gl = hexc(C[r.tier]) * 7.f; }
  int a = L.a, b = L.b, k = r.bike;
  F sr = r.star > 0 ? sat(r.star * 2) : -fade[i]; // にじ色に光る強さ(マイナスは、すかす量)
  if (bikes) {
  put(PT_FRAME + k, W, a, b, gl, sr);
  F sa = -(r.st * .13f) + r.dd * .26f + r.aR * .21f + p.bar;
  V3 ax = norm(BK_HEAD1 - BK_HEAD0);
  M4 H; { V3 u = ax, x0(1, 0, 0), z0 = cross(x0, u); H.x = x0 * std::cos(sa) - z0 * std::sin(sa), H.z = x0 * std::sin(sa) + z0 * std::cos(sa), H.y = u; M4 I; I.x = x0, I.y = u, I.z = z0; H = H * mInv(I); H = mT(BK_HEAD0) * H * mT(-BK_HEAD0); }
  M4 K = W * H;
  put(PT_FORK + k, K, a, b, gl, sr);
  F wa = std::fmod(r.wheel, TAU);
  M4 wf = K * mT(BK_F) * mRX(wa), wr = W * mT(BK_R) * mRX(wa + .7f);
  put(PT_WHEEL + k, wf, a, b, gl, sr), put(PT_WHEEL + k, wr, a, b, gl, sr);
  // 速く回るスポークは、すける円盤に入れかわる
  F bl = smooth(3.f, 9.f, r.v);
  if (bl < .98f) put(PT_SPOKE + k, wf, a, b, gl, sr), put(PT_SPOKE + k, wr, a, b, gl, sr);
  if (bl > .02f) put(PT_BLUR, wf, a, b, V3(), bl), put(PT_BLUR, wr, a, b, V3(), bl);
  put(PT_CRANK, W * mT(BK_BB) * mRX(p.ck), a, b, gl, sr);
  for (int s = 0; s < 2; s++) { F A = p.ck + (s ? 0 : PI), q2 = s ? -1.f : 1.f; put(PT_PEDAL, W * mT(BK_BB + V3(q2 * .118f, -std::sin(A) * BK_CR, std::cos(A) * BK_CR)) * mRX(.25f + .16f * std::sin(A + .6f)), a, b, V3(), sr); }
  pose(S, i, WR, dt);
  }
  // 持っているアイテム
  auto item = [&](int it, const M4& m) {
    if (it == I_CONE || it == I_CONE3) put(PT_CONE, m, 0xffffff, 0xffffff);
    else if (it == I_BOTTLE || it == I_BOTTLE3) put(PT_BOTTLE, m * mT(V3(0, 0, 0)), 0xffffff, 0xffffff);
    else if (it == I_FIRE) put(PT_FIRE, m * mT(V3(0, .12f, 0)) * mRY(t * 9), 0xffffff, 0xffffff);
  };
  if (r.trail) item(r.trail, B * mT(V3(0, .02f, -1.12f)));
  if (r.orbit > 0) for (int n = 0; n < r.orbit; n++) { F A = r.orbitA + TAU * n / 3; item(I_BOTTLE, mT(r.p + V3(std::cos(A) * 1.25f, .22f, std::sin(A) * 1.25f)) * mRY(-A)); }
  if (r.star > 0) put(PT_SHELL, sc3(W, 1.02f + .01f * std::sin(t * 20)), L.a, L.b, gl * (bikes ? .012f : .04f), (bikes ? .20f : .85f) * sat(r.star * 2));
  if (r.train > 0) put(PT_SHELL, W * mS(.92f, .98f, 1.34f), 0x40ffe0, 0xffffff, V3(.02f, .20f, .18f), .55f * sat(r.train * 2));
}

// 観客の人・ふく・かさを決める(いつも同じ結果になる)
void Scene::initCrowd(const Track& T, const std::vector<F>& c) {
  static const int TOP[12] = {0x1c2230, 0x5b1f28, 0xc9c4b8, 0x2f4a3a, 0xa8752f, 0x3a3f4a, 0xb04a5c, 0x26456b, 0xe2ddd2, 0x6b4a35, 0x101114, 0x7d8894}, BOT[6] = {0x14161c, 0x26334a, 0x3b3f46, 0x574a3a, 0x1c1c20, 0x44566e};
  static const int UM[9] = {0x141518, 0x1d2b4a, 0x8c1f2c, 0xd9c9a4, 0x2d5a46, 0x101014, 0xc26a7e, 0x3a3d44, 0x5b7fa8};
  crowd.clear();
  Rng g(77);
  for (size_t i = 0; i + 3 < c.size(); i += 4) {
    CW q;
    q.p = V3(c[i], c[i + 1], c[i + 2]), q.yaw = c[i + 3] + g.r(-.35f, .35f), q.sc = g.r(.94f, 1.05f);
    int bi = 0; F bd = 1e9f;
    for (int k = 0; k < T.n; k += 2) { F d = len2(T.s[k].p - q.p); if (d < bd) bd = d, bi = k; }
    bool roof = T.s[bi].fl & (FL_ROOF | FL_TUNNEL);
    int u = g.i(100);
    q.rig = 8 + (u < 90 ? g.i(5) : 5 + g.i(2));
    bool kid = q.rig >= 13;
    int w = g.i(100);
    q.pose = roof ? (w < 26 ? 0 : w < 50 ? 1 : w < 74 ? 2 : 5) : w < 13 ? 0 : w < 22 ? 1 : w < 34 ? 2 : w < 68 ? 3 : w < 92 ? 4 : 5;
    if (kid && q.pose > 2) q.pose = g.i(3);
    q.vinyl = g.f() < .46f, q.umb = UM[g.i(9)];
    int a = TOP[g.i(12)], b = BOT[g.i(6)];
    q.a[0] = a >> 16, q.a[1] = a >> 8, q.a[2] = a, q.a[3] = kid || g.f() < .22f ? 0 : 255, q.b[0] = b >> 16, q.b[1] = b >> 8, q.b[2] = b, q.b[3] = g.f() < .3f ? 0 : 255;
    crowd.push_back(q);
  }
  std::stable_sort(crowd.begin(), crowd.end(), [](const CW& a, const CW& b) { return a.rig < b.rig; });
}

void Scene::frame(Sim& S, F dt) {
  if (bones.empty()) bones.assign((size_t)(NR + (NRIG - 8) * NCP) * MAXJ * 12, 0.f);
  t += dt, nl = 0, tmp.clear();
  const Cam& C = S.cam;
  const Racer& me = S.R[0];
  Track& T = *S.t;
  // 明かり: 自分の前の明かりと、近い選手の明かりから
  for (int i = 0; i < NR; i++) bike(S, i, dt);
  int od[NR]; for (int i = 0; i < NR; i++) od[i] = i;
  std::sort(od, od + NR, [&](int a, int b) { return len2(S.R[a].p - C.eye) < len2(S.R[b].p - C.eye); });
  F fl = 1 + 6 * S.flash; (void)fl;
  int heads = 0;
  for (int o = 0; o < NR; o++) {
    int i = od[o];
    if (!vis[i]) continue;
    Racer& r = S.R[i];
    const M4& W = bw[i];
    F d2 = len2(r.p - C.eye);
    if (heads < 4 && d2 < 55 * 55) light(W.pt(V3(0, .86f, .62f)), i ? 15.f : 24.f, V3(1.f, 1.02f, 1.08f) * (i ? 13.f : 26.f), norm(W.dir(V3(0, -.16f, 1))), .93f, .74f), heads++;
    if (d2 > 45 * 45) continue;
    if (!i && C.sky > .05f) { V3 q = r.p + V3(0, 1, 0), a = norm(C.eye - q); light(q + a * 2.6f + V3(0, 1.7f, 0), 6.5f, V3(1.f, .97f, .92f) * (11.f * C.sky)); } // 空中の自分が、夜の街にまぎれないように
    V3 bp = r.p - fwdOf(r.dir + r.body) * .55f + V3(0, .28f, 0);
    static const int TC[4] = {0, 0x4fc0ff, 0xffa030, 0xff4fd0};
    F fk = .8f + .35f * noise2(t * 23 + i * 9, 3);
    if (r.star > 0) light(r.p + V3(0, .9f, 0), 7, V3(.6f + .5f * std::sin(t * 9), .6f + .5f * std::sin(t * 9 + 2), .6f + .5f * std::sin(t * 9 + 4)) * 6.f);
    else if (r.boostT > 0) light(bp, 6.5f, hexc(r.boostKind == 1 ? (r.boostK > 1.33f ? 0xff6ad8 : r.boostK > 1.27f ? 0xffa848 : 0x58c8ff) : 0xff9038) * (7.f * fk * sat(r.boostT * 3)));
    else if (r.dd && r.tier && !r.air) light(bp + V3(0, -.12f, 0), 5, hexc(TC[r.tier]) * (3.f + 1.6f * r.tier) * fk);
    if (r.train > 0) light(r.p + V3(0, 1, 0), 8, V3(.3f, 2.4f, 2.1f) * fk);
  }
  auto near_ = [&](V3 p, F d) { V3 q = p - C.eye; F l = len(q); return l < d && (dot(q, C.f) > l * .35f || l < 5); };
  // コイン・箱
  for (size_t i = 0; i < T.coins.size(); i++) {
    const Spot& b = T.coins[i];
    if (b.t > 0 || !near_(b.p, 130)) continue;
    F k = b.t > -9 ? 1 : 1;
    put(PT_COIN, mT(b.p + V3(0, .04f * std::sin(t * 2.6f + i), 0)) * mRY(t * 3.4f + i * .5f) * mS(k * 1.05f, k * 1.05f, k * 1.05f), 0xffc23c, 0xffffff);
  }
  for (size_t i = 0; i < T.boxes.size(); i++) {
    const Spot& b = T.boxes[i];
    if (b.t > 0 || !near_(b.p, 140)) continue;
    F h = t * .22f + i * .21f; auto cs = [&](F o) { return .5f + .5f * std::sin((h + o) * TAU); };
    V3 g = V3(cs(0), cs(.33f), cs(.66f)); g = mul(g, g) * 5.0f + V3(.25f, .3f, .35f);
    M4 m = mT(b.p + V3(0, .07f * std::sin(t * 1.9f + i * 1.3f), 0)) * mRY(t * .9f + i) * mRZ(.16f);
    put(PT_BOXIN, m, 0xffffff, 0xffffff, g), put(PT_BOX, m, 0xffffff, 0xffffff, g * .12f, 1);
  }
  // 道の上のアイテム
  for (Ent& e : S.E) {
    if (!e.type) continue;
    if (!near_(e.p, 170) && e.type != I_COMET) continue;
    M4 m = mT(e.p) * mRY(e.yaw);
    F fk = .8f + .4f * noise2(t * 29, e.t);
    switch (e.type) {
      case I_CONE: put(PT_CONE, e.st == 1 ? m * mT(V3(0, .2f, 0)) * mRX(e.t * 9) * mT(V3(0, -.2f, 0)) : m, 0xffffff, 0xffffff); break;
      case I_BOTTLE: put(PT_BOTTLE, m * mT(V3(0, .15f, 0)) * mRX(e.t * 26) * mT(V3(0, -.15f, 0)), 0xffffff, 0xffffff); break;
      case I_FIRE: put(PT_FIRE, m * mT(V3(0, .10f, 0)) * mRY(e.t * 31), 0xffffff, 0xffffff), light(e.p + V3(0, .3f, 0), 8, V3(9, 4.2f, 1.2f) * fk); break;
      case I_BUBBLE: { F q = 1 + .06f * std::sin(e.t * (6 + e.t * 9)); put(PT_BUBBLE, m * mS(q, q, q), 0xff9ae0, 0xffffff, V3(4, 1.2f, 3)), put(PT_FOAM, m * mS(q, q, q), 0xffffff, 0xffffff, V3(.12f, .10f, .14f), .9f), light(e.p + V3(0, .5f, 0), 5, V3(3, .9f, 2.4f)); break; }
      case I_COMET: put(PT_COMET, m * mT(V3(0, .2f, 0)) * mRY(e.t * 8), 0xffffff, 0xffffff), light(e.p + V3(0, .4f, 0), 22, V3(8, 17, 26) * fk); break;
      case 101: { F k = sat(e.t / .42f), R_ = .6f + 6.0f * k; put(PT_RING, mT(e.p) * mS(R_, 1.4f - .8f * k, R_), 0xffffff, 0xffffff, V3(1.0f, .78f, .28f) * (3.2f * (1 - k)), 1 - k), light(e.p, 9, V3(8, 6, 2) * (1 - k)); break; }
      case 102: put(PT_COIN, m * mRY(e.t * 7), 0xffc23c, 0xffffff); break;
    }
  }
  // 観客
  if (bikes) people(S);
  cinst.clear(), cdraws.clear();
  for (int g = 8; g < NRIG; g++) {
    if (!rig[g].n) continue;
    int f0 = (int)cinst.size(), nn = 0;
    for (int pass = 0; pass < 2; pass++)
      for (const CW& q : crowd) {
        if (q.rig != g) continue;
        V3 v = q.p + V3(0, 1, 0) - C.eye;
        F l = len(v);
        if (l > 150 || (l > 4 && dot(v, C.f) < l * .30f) || (l < 24) == (pass == 1)) continue;
        // 選手が近くを通ると、そちらを向く
        CInst c{q.p.x, q.p.y, q.p.z, q.yaw, (F)(NR + (g - 8) * NCP + q.pose), q.sc, {q.a[0], q.a[1], q.a[2], q.a[3]}, {q.b[0], q.b[1], q.b[2], q.b[3]}};
        cinst.push_back(c);
        if (!pass) nn++;
        if (q.pose == 3 || q.pose == 4) {
          M4 m = mT(q.p) * mRY(q.yaw) * mS(q.sc, q.sc, q.sc) * hand[(g - 8) * NCP + q.pose];
          put(PT_ROD, m, q.umb, q.umb), put(q.vinyl ? PT_VINYL : PT_CANOPY, m, q.vinyl ? 0xffffff : q.umb, q.umb, V3(), .8f);
        }
      }
    if ((int)cinst.size() > f0) cdraws.push_back({g, f0, nn, (int)cinst.size() - f0});
  }
  // 選手(骨は世界の座標で入っている)。服の色も、自転車に合わせる
  for (int i = 0; i < NR && bikes; i++) {
    if (!vis[i]) continue;
    int lk = S.R[i].look, c = LOOKS[lk].a, d = LOOKS[lk].kit ? LOOKS[lk].b : 0x181a20;
    cinst.push_back({0, 0, 0, 0, (F)i, 1, {(uint8_t)(c >> 16), (uint8_t)(c >> 8), (uint8_t)c, (uint8_t)(lk > 2 ? 235 : 0)}, {(uint8_t)(d >> 16), (uint8_t)(d >> 8), (uint8_t)d, (uint8_t)(lk > 2 ? 190 : 0)}});
    cdraws.push_back({lk, (int)cinst.size() - 1, 1, 1});
  }
  // 部品ごとにまとめる
  int cnt[PT_N] = {}, at[PT_N];
  for (auto& q : tmp) cnt[q.first]++;
  draws.clear(), nSolid = 0, inst.resize(tmp.size());
  for (int k = 0, a = 0; k < PT_N; k++) { at[k] = a; if (cnt[k]) { draws.push_back({k, a, cnt[k]}); if (k < PT_SOLID_N) nSolid = (int)draws.size(); } a += cnt[k]; }
  for (auto& q : tmp) inst[at[q.first]++] = q.second;
  // 粒
  pv.clear();
  for (const Part& q : S.P) {
    if (q.life <= 0) continue;
    V3 v = q.p - C.eye;
    F l2 = len2(v);
    if (l2 > 95 * 95 || dot(v, C.f) < .1f) continue;
    F k = q.life / q.max, a = q.a / 255.f * (q.type == 1 || q.type == 4 ? k : std::min(1.f, k * 2.2f));
    V3 c = hexc(q.r << 16 | q.g << 8 | q.b);
    F o[12] = {q.p.x, q.p.y, q.p.z, q.size, q.v.x, q.v.y, q.v.z, (F)q.type, c.x, c.y, c.z, a};
    pv.insert(pv.end(), o, o + 12);
  }
  // 映り込みの面: 少し先の路面(水びたしの所は、水の面)
  const Smp& w = T.at(me.s + (C.back > 0 ? -5.f : S.phase == 0 || S.phase >= 3 ? 0.f : 5.f));
  V3 wn = w.n, wp = w.p;
  if (S.phase == 0) { int i; F s, d; T.locate(C.eye, 0, T.n, i, s, d); wn = T.s[i].n, wp = T.s[i].p; if (T.s[i].fl & FL_FLOOD) wp.y = T.water, wn = V3(0, 1, 0); }
  else if (w.fl & FL_FLOOD) wp.y = std::max(wp.y, T.water), wn = V3(0, 1, 0);
  pn = !warm || S.phase == 0 ? wn : norm(damp(pn, wn, 9, dt));
  bool roof = w.fl & (FL_ROOF | FL_TUNNEL);
  open_ = !warm ? (roof ? 0.f : 1.f) : damp(open_, roof ? 0.f : 1.f, 5, dt), warm = true;
  F fv = C.fov * PI / 180;
  F spd = me.v * 3.6f;
  F V[64] = {C.eye.x, C.eye.y, C.eye.z, fv, C.r.x, C.r.y, C.r.z, t, C.u.x, C.u.y, C.u.z, S.flash, C.f.x, C.f.y, C.f.z, open_, C.vel.x, C.vel.y, C.vel.z, sat(me.boostT * 4) * (me.boostT > 0), pn.x, pn.y, pn.z, -dot(pn, wp),
             (F)S.phase, S.phT, S.race, S.time, spd, (F)me.coins, (F)me.rank, (F)me.lap, (F)S.laps, (F)me.item[0], (F)me.item[1], (F)me.cnt[0], (F)me.cnt[1], me.roul, (F)me.roulSlot, me.star, me.train, me.imo, (F)me.dd, (F)me.tier, me.charge, me.boostT, me.wind, S.warn, (F)S.warnType, me.wrongT,
             (F)me.state, me.fin ? 1.f : 0.f, me.finT, me.best, me.lapT0, me.s, me.air ? 1.f : 0.f, me.fly && me.air ? 1.f : 0.f, (F)me.surf, (F)me.fl, me.slipT, S.thunder, (F)(pv.size() / 12), C.back};
  std::memcpy(view, V, sizeof V);
  int why = 0; F bad = S.badness(me, &why);
  bool sky = me.fly && me.air && me.state == RS_RUN && me.train <= 0;
  F Q[16] = {sky ? 1.f : 0.f, wrapA(me.aF), wrapA(me.aS), me.aR, me.left, me.airT, (F)me.res, me.resT, (F)me.nF, (F)me.nS, (F)(me.nR + me.whip), bad, (F)why, (F)(sky ? S.cueOf(me) : 0), S.safeOf(0), S.safeOf(1)};
  std::memcpy(trick, Q, sizeof Q);
  for (int i = 0; i < NR; i++) {
    const Racer& r = S.R[i];
    F q[16] = {r.p.x, r.p.y, r.p.z, r.s, r.d, (F)r.prog, (F)r.rank, (F)r.lap, r.fin ? 1.f : 0.f, r.finT, (F)r.look, r.v, r.star > 0 ? r.star : -fade[i], (F)r.coins, r.best, (F)r.bike};
    std::memcpy(rc[i], q, sizeof q);
  }
}
