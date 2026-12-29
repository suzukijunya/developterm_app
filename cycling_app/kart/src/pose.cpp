// 骨の姿勢。自転車の座標(z 前・y 上・x 左、m)で手足の行き先を決めて、ひじとひざを解く
#include "scene.h"

void Rig::done() {
  for (int j = 0; j < n; j++) loc[j] = par[j] >= 0 ? mInv(rest[par[j]]) * rest[j] : rest[j];
  int k = 0; bool in_[MAXJ] = {};
  while (k < n) { int k0 = k; for (int j = 0; j < n; j++) if (!in_[j] && (par[j] < 0 || in_[par[j]])) ord[k++] = j, in_[j] = true; if (k == k0) break; }
}
static M4 basisOf(V3 a, V3 h) {
  M4 m;
  m.x = norm(a);
  V3 z = cross(m.x, h);
  if (len2(z) < 1e-8f) z = cross(m.x, V3(0, 1, .01f));
  m.z = norm(z), m.y = cross(m.z, m.x);
  return m;
}
struct Poser {
  const Rig& r; M4 G[MAXJ]; bool set[MAXJ] = {};
  explicit Poser(const Rig& q) : r(q) {}
  V3 rp(int b) const { return r.rest[r.bone[b]].p; }
  F L(int a, int b) const { return len(rp(b) - rp(a)) * r.sc; }
  void put(int b, V3 p, V3 rd, V3 rh, V3 d, V3 h) {
    int j = r.bone[b];
    M4 R = basisOf(d, h) * mInv(basisOf(rd, rh)), q = r.rest[j];
    q.p = V3(), q = R * q;
    q.x *= r.sc, q.y *= r.sc, q.z *= r.sc, q.p = p, G[j] = q, set[j] = true;
  }
  // 2本の骨のつなぎ目(ひじ・ひざ)。A は届く所まで縮める
  static V3 joint(V3 H, V3& A, F l1, F l2, V3 pole) {
    V3 d = A - H;
    F D = len(d), M = (l1 + l2) * .998f, m = std::fabs(l1 - l2) + .02f;
    V3 n = D > 1e-5f ? d * (1 / D) : V3(0, -1, 0);
    F q = clampf(D, m, M);
    if (q != D) A = H + n * q, D = q;
    F a = (l1 * l1 - l2 * l2 + D * D) / (2 * D), h = std::sqrt(std::max(0.f, l1 * l1 - a * a));
    V3 s = pole - n * dot(pole, n);
    return H + n * a + norm(s) * h;
  }
  void leg(int s, V3 H, V3 A, V3 toe, V3 pole) {
    V3 X(1, 0, 0);
    V3 K = joint(H, A, L(BN_THI + s, BN_CALF + s), L(BN_CALF + s, BN_FOOT + s), pole);
    V3 h = cross(pole, A - H); // ひざの曲がる軸(左が +)
    if (len2(h) < 1e-6f) h = X;
    h = norm(h); if (h.x < 0) h = -h;
    put(BN_THI + s, H, rp(BN_CALF + s) - rp(BN_THI + s), X, K - H, h), put(BN_CALF + s, K, rp(BN_FOOT + s) - rp(BN_CALF + s), X, A - K, h), put(BN_FOOT + s, A, rp(BN_TOE + s) - rp(BN_FOOT + s), X, toe, h);
  }
  void arm(int s, V3 S, V3 W, V3 pole, V3 hand) {
    V3 F_(0, 0, 1);
    V3 E = joint(S, W, L(BN_UARM + s, BN_FARM + s), L(BN_FARM + s, BN_HAND + s), pole);
    V3 u = norm(E - S), f = norm(W - E), hu = f - u * dot(u, f), hf = -(u - f * dot(f, u));
    if (len2(hu) < 1e-4f) hu = hf = -norm(pole);
    V3 rd = rp(BN_HAND + s) - rp(BN_FARM + s);
    put(BN_UARM + s, S, rp(BN_FARM + s) - rp(BN_UARM + s), F_, u, hu), put(BN_FARM + s, E, rd, F_, f, hf), put(BN_HAND + s, W, rd, F_, len2(hand) > 0 ? hand : f, hf);
  }
  void out(F* o, const M4& W, const F curl[2]) {
    for (int k = 0; k < r.n; k++) {
      int j = r.ord[k];
      if (!set[j]) G[j] = r.par[j] >= 0 ? G[r.par[j]] * r.loc[j] : mS(r.sc, r.sc, r.sc) * r.rest[j];
    }
    // 指を曲げる(根もとから順に)
    for (int s = 0; s < 2; s++)
      for (int i = 0; i < 5; i++)
        for (int k = 0; k < 3; k++) { int j = r.fing[s][i][k]; if (j >= 0) G[j] = G[r.par[j]] * r.loc[j] * mRZ((i == 0 ? .35f : k == 0 ? .9f : 1.f) * curl[s]); }
    for (int j = 0; j < r.n; j++) {
      M4 m = W * G[j] * r.ibm[j];
      F* q = o + j * 12;
      q[0] = m.x.x, q[1] = m.y.x, q[2] = m.z.x, q[3] = m.p.x, q[4] = m.x.y, q[5] = m.y.y, q[6] = m.z.y, q[7] = m.p.y, q[8] = m.x.z, q[9] = m.y.z, q[10] = m.z.z, q[11] = m.p.z;
    }
  }
};

static F ease(F k) { k = sat(k); return k * k * (3 - 2 * k); }

void Scene::pose(Sim& S, int i, const M4& W, F dt) {
  const Racer& r = S.R[i];
  const Rig& g = rig[r.look];
  PoseS& p = ps[i];
  if (!g.n) return;
  Poser P(g);
  F k = g.sc / .0097f;
  // 腰と背中
  F phi = mix(mix(.73f, .49f, p.tuck), 1.12f, p.gl);
  phi = mix(phi, .80f, p.stand), phi = mix(phi, 1.42f, p.cheer), phi = mix(phi, .96f, ease(p.fd)), phi -= p.sq * .22f;
  F bob = std::sin(p.ck * 2) * .006f * r.pedal;
  V3 H(-p.turn * .035f + p.sway * .55f, .958f + .105f * p.stand - .03f * p.sq + bob, -.196f + .135f * p.stand - .02f * p.tuck);
  H.y += .05f * p.gl + .02f * p.cheer;
  F LT = .53f * (g.sc / .01f);
  V3 sd(-p.turn * .16f + p.sway * .4f, std::sin(phi), std::cos(phi));
  sd = norm(sd);
  V3 X(1, 0, 0), UP(0, 1, 0), perp = norm(cross(sd, X)), Sh = H + sd * LT;
  if (perp.y < 0) perp = -perp;
  auto rotX = [&](F a) { return norm(sd * std::cos(a) + norm(cross(sd, X)) * std::sin(a)); }; // 起こす向きが +
  V3 yawX(std::cos(p.headY * .35f), 0, -std::sin(p.headY * .35f));
  F hipY = P.rp(BN_THI).y, shY = P.rp(BN_UARM).y;
  auto along = [&](int b) { F f = (P.rp(b).y - hipY) / (shY - hipY); return H + sd * (LT * f) + perp * (std::sin(clampf(f, 0, 1) * PI) * .028f); };
  F up = p.cheer * .6f + p.gl * .4f;
  P.put(BN_PEL, H, UP, X, rotX(.24f * (1 - up)), X), P.put(BN_SP, along(BN_SP), UP, X, rotX(.13f * (1 - up)), X), P.put(BN_SP1, along(BN_SP1), UP, X, rotX(0), mix(X, yawX, .5f)), P.put(BN_SP2, along(BN_SP2), UP, X, rotX(-.15f * (1 - up)), yawX);
  F na = std::min(phi + .32f, 1.45f), ha = clampf(na + .34f - .1f * p.tuck, .75f, 1.52f);
  V3 nd(-p.turn * .10f, std::sin(na), std::cos(na)), hd(p.turn * .10f, std::sin(ha), std::cos(ha)), np = along(BN_NECK);
  P.put(BN_NECK, np, UP, X, nd, yawX);
  V3 hx(std::cos(p.headY), 0, -std::sin(p.headY)), hp = np + norm(nd) * P.L(BN_NECK, BN_HEAD);
  V3 hz(std::sin(p.headY), 0, std::cos(p.headY));
  P.put(BN_HEAD, hp, UP, X, norm(V3(hd.x, hd.y, 0) + hz * hd.z), hx);
  // 足
  F th = p.ck;
  for (int s = 0; s < 2; s++) {
    F q = s ? -1.f : 1.f, a = th + (s ? 0 : PI);
    V3 pd = BK_BB + V3(q * .118f, -std::sin(a) * BK_CR, std::cos(a) * BK_CR);
    F tilt = .30f + .16f * std::sin(a + .6f); // かかとの上がり具合
    V3 toe = P.rp(BN_TOE + s) - P.rp(BN_FOOT + s);
    toe.x *= .3f;
    V3 td = mRX(tilt).dir(toe) * g.sc;
    V3 A = pd + V3(0, .022f, .012f) - td;
    if (p.foot[s] > .01f) { // ドリフトの内側の足を、前に出す
      V3 A2(q * .33f, .36f, .33f); V3 t2 = mRX(-.25f).dir(toe) * g.sc;
      F w = ease(p.foot[s]);
      A = mix(A, A2, w), td = mix(td, t2, w);
    }
    if (!s && p.fd > .01f) { V3 A4(.30f, .150f, .05f), t4 = mRX(.42f).dir(toe) * g.sc; F w = ease(p.fd); A = mix(A, A4, w), td = mix(td, t4, w); } // 足をつく
    if (p.flail > .01f) { V3 A3(q * .30f, .50f + .12f * std::sin(t * 17 + s * 2), .10f + .2f * std::sin(t * 13 + s * 3)); A = mix(A, A3, ease(p.flail)); }
    if (r.trick == 3 && r.air) { F w = std::sin(PI * sat(r.trickT / .62f)); A = mix(A, V3(q * .16f, .98f, -.85f), ease(w)), td = mix(td, V3(0, -.10f, -.10f), ease(w)); }
    V3 hip = H + V3(P.rp(BN_THI + s).x * g.sc, 0, 0);
    P.leg(s, hip, A, td, V3(q * (.10f + .5f * p.foot[s]), .35f, 1));
  }
  // 腕
  F curl[2] = {1, 1};
  F sa = -(r.st * .13f) + r.dd * .26f; // ハンドルの切れ角
  V3 ax = norm(BK_HEAD1 - BK_HEAD0);
  for (int s = 0; s < 2; s++) {
    F q = s ? -1.f : 1.f;
    V3 hood(q * .203f, .893f, .515f), drop(q * .212f, .742f, .470f), Hn = mix(hood, drop, ease(p.tuck));
    V3 v = Hn - BK_HEAD0; // ハンドルと一緒に回す
    Hn = BK_HEAD0 + v * std::cos(sa) + cross(ax, v) * std::sin(sa) + ax * (dot(ax, v) * (1 - std::cos(sa)));
    V3 c = V3(P.rp(BN_UARM + s).x * g.sc, 0, 0), sh = Sh + V3(c.x * std::cos(p.headY * .35f), 0, -c.x * std::sin(p.headY * .35f)) + perp * -.01f;
    V3 hdv = norm(mix(V3(-q * .06f, -.38f, 1), V3(-q * .05f, -.25f, 1), p.tuck));
    V3 w = Hn - hdv * (.088f * k) + V3(0, .022f, 0), pole(q * .62f, -1, -.25f);
    F lift = 0; V3 to, dir;
    if (s == 1 && p.gl > .01f) lift = ease(p.gl), to = V3(-.13f, 1.66f, .20f), dir = V3(0, 1, .12f);
    if (p.cheer > .01f) { F wv = std::sin(t * 6.5f + s * 1.3f + i); int cm = LOOKS[r.look].cheer; bool both = r.rank < 3; if (both || s == (cm & 1)) lift = ease(p.cheer), to = V3(q * (.36f + .10f * wv), 1.80f + .05f * wv, .10f), dir = V3(q * .25f * wv, 1, .05f), curl[s] = both ? .9f : .15f; }
    if (s == 1 && p.arm > .01f && p.cheer < .1f) lift = std::max(lift, ease(p.arm)), to = V3(-.36f, mix(1.62f, 1.28f, sat(r.useT / .3f)), mix(-.10f, .72f, ease(r.useT / .24f))), dir = V3(0, .1f, 1), curl[s] = .5f;
    if (p.flail > .01f) lift = ease(p.flail), to = V3(q * .62f, 1.42f + .18f * std::sin(t * 19 + s * 2.4f), .15f), dir = V3(q, .4f, .2f), curl[s] = .2f;
    if (r.trick && r.trick < 3 && r.air && s == (r.trick == 2)) { F u = ease(std::sin(PI * sat(r.trickT / .62f))); if (u > lift) lift = u, to = V3(q * .62f, 1.72f, .0f), dir = V3(q * .6f, 1, 0), curl[s] = .2f; }
    if (lift > 0) w = mix(w, to, lift), hdv = norm(mix(hdv, norm(dir), lift)), pole = mix(pole, V3(q * 1.f, -.4f, -.35f), lift);
    P.arm(s, sh, w, pole, hdv);
  }
  P.out(&bones[(size_t)i * MAXJ * 12], W, curl);
  // ヘルメット
  int hj = g.bone[BN_HEAD];
  M4 hm = W * P.G[hj];
  // 頭の骨の向き(x が上・y が前)を、ヘルメットの向き(y が上・z が前・x が左)に直す
  F u = 1 / g.sc;
  M4 R = hm; R.y = hm.x * u, R.z = hm.y * u, R.x = cross(R.y, R.z), R.p = hm.p;
  F hs = g.sc / .0097f;
  R.x *= hs, R.y *= hs, R.z *= hs;
  const Look& L = LOOKS[r.look];
  F sr = r.star > 0 ? sat(r.star * 2) : -fade[i];
  put(PT_HELMET, R, L.a, L.b, V3(), sr);
  if (L.kit) put(PT_GLASS, R, L.a, L.b, V3(), sr);
  // かさ
  if (p.gl > .05f) {
    M4 hnd = W * P.G[g.bone[BN_HAND + 1]];
    F q = ease(p.gl);
    M4 um; um.p = hnd.p + W.dir(V3(0, .02f, .06f)), um.y = norm(mix(W.y, V3(0, 1, 0), .5f)), um.z = norm(W.z - um.y * dot(W.z, um.y)), um.x = cross(um.y, um.z);
    F sx = mix(.12f, 1.55f, q), sy = mix(1.1f, 1.25f, q);
    um.x *= sx, um.z *= sx, um.y *= sy;
    put(PT_ROD, um, L.umb, L.b), put(PT_CANOPY, um, L.umb, L.b);
  }
}

// 観客: 7つの姿勢(手をふる・手をたたく・かさを持つ…)を、毎コマ計算して、みんなで使い回す
void Scene::people(Sim& S) {
  for (int m = 8; m < NRIG; m++) {
    const Rig& g = rig[m];
    if (!g.n) continue;
    for (int c = 0; c < NCP; c++) {
      Poser P(g);
      F ph = t * (1.0f + .13f * c) + m * 1.7f + c * 2.1f, sw = std::sin(ph * 1.3f), bb = c < 3 ? std::fabs(std::sin(ph * 3.1f)) * .035f : .004f * sw;
      F hy = P.rp(BN_THI).y * g.sc;
      V3 H(.012f * sw, hy - .02f + bb, 0), X(1, 0, 0), UP(0, 1, 0), sd = norm(V3(.02f * sw, 1, c < 3 ? .05f : .015f));
      auto along = [&](int b) { return H + sd * ((P.rp(b).y - P.rp(BN_THI).y) * g.sc) + V3(0, 0, P.rp(b).z * g.sc); };
      F ty = .10f * std::sin(ph * .7f);
      V3 yx(std::cos(ty), 0, -std::sin(ty));
      P.put(BN_PEL, H, UP, X, sd, X), P.put(BN_SP, along(BN_SP), UP, X, sd, X), P.put(BN_SP1, along(BN_SP1), UP, X, sd, X), P.put(BN_SP2, along(BN_SP2), UP, X, sd, yx), P.put(BN_NECK, along(BN_NECK), UP, X, sd, yx);
      F hyaw = .35f * std::sin(ph * .45f + c);
      P.put(BN_HEAD, along(BN_HEAD), UP, X, norm(sd + V3(0, 0, .03f)), V3(std::cos(hyaw), 0, -std::sin(hyaw)));
      F curl[2] = {.35f, .35f};
      for (int s = 0; s < 2; s++) {
        F q = s ? -1.f : 1.f;
        V3 fx(P.rp(BN_FOOT + s).x * g.sc * 1.05f, P.rp(BN_FOOT + s).y * g.sc + bb * .8f, P.rp(BN_FOOT + s).z * g.sc + (s ? .03f : -.03f)), hip = H + V3(P.rp(BN_THI + s).x * g.sc, 0, 0);
        P.leg(s, hip, fx, (P.rp(BN_TOE + s) - P.rp(BN_FOOT + s)) * g.sc, V3(q * .12f, 0, 1));
        V3 sh = along(BN_UARM + s) + V3(P.rp(BN_UARM + s).x * g.sc, 0, 0), w, d, pole(q * .7f, -1, -.4f);
        F top = sh.y;
        if (c == 0) { F v = std::sin(ph * 5 + s); w = V3(q * (.34f + .12f * v), top + .40f + .05f * v, .10f), d = V3(q * .3f * v, 1, .1f), curl[s] = .1f; }                 // 両手をふる
        else if (c == 1) { F v = .5f + .5f * std::sin(ph * 9); w = V3(q * (.045f + .11f * v), top - .10f, .30f), d = V3(-q * .25f, .75f, .5f), curl[s] = .05f; }             // 手をたたく
        else if (c == 2) { F v = std::sin(ph * 6); if (s) w = V3(q * .22f, top + .42f + .06f * v, .12f), d = V3(0, 1, .1f), curl[s] = 1.1f; else w = V3(q * .27f, top - .46f, .06f), d = V3(0, -1, .1f); } // こぶしを上げる
        else if (c == 5) { w = V3(q * (.09f + .01f * sw), top - .22f, .27f), d = V3(-q * .7f, .25f, .5f), curl[s] = .5f; }                                                    // うでを前で組むように
        else if (s) { w = V3(-.13f, top - .17f + .006f * sw, .26f), d = V3(.1f, .55f, .8f), curl[s] = 1.05f; }                                                                 // かさを持つ
        else { F v = c == 4 ? .5f + .5f * std::sin(ph * 5.5f) : 0; w = c == 4 ? V3(.30f + .10f * v, top + .22f + .05f * v, .2f) : V3(.26f, top - .47f, .05f), d = c == 4 ? V3(.3f * v, 1, .2f) : V3(0, -1, .12f), curl[s] = c == 4 ? .1f : .4f; }
        P.arm(s, sh, w, pole, norm(d));
      }
      P.out(&bones[(size_t)(NR + (m - 8) * NCP + c) * MAXJ * 12], M4(), curl);
      M4 h; h.p = P.G[g.bone[BN_HAND + 1]].p + V3(.015f, .015f, .075f), h.y = norm(V3(-.10f + .02f * sw, 1, -.06f)), h.z = norm(V3(0, 0, 1) - h.y * h.y.z), h.x = cross(h.y, h.z);
      hand[(m - 8) * NCP + c] = h;
    }
  }
}
