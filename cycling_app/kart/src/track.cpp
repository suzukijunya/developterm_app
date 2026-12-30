#include "track.h"

// 制御点を通るなめらかな線(Catmull-Rom)にして、同じ間隔の点に並べ直す
void Track::spline(const std::vector<CP>& cp, bool lp, F step) {
  loop = lp;
  int m = (int)cp.size(), segs = lp ? m : m - 1;
  auto C = [&](int i) -> const CP& { return cp[lp ? ((i % m) + m) % m : (i < 0 ? 0 : i >= m ? m - 1 : i)]; };
  const int Q = 48;
  std::vector<V3> P;
  std::vector<F> W, B, U, L;
  auto cr = [](F a, F b, F c, F d, F t0, F t1, F t2, F t3, F t) {
    // 間隔に合わせた Catmull-Rom(急な所でも輪にならない)
    F A1 = a * (t1 - t) / (t1 - t0) + b * (t - t0) / (t1 - t0), A2 = b * (t2 - t) / (t2 - t1) + c * (t - t1) / (t2 - t1), A3 = c * (t3 - t) / (t3 - t2) + d * (t - t2) / (t3 - t2);
    F B1 = A1 * (t2 - t) / (t2 - t0) + A2 * (t - t0) / (t2 - t0), B2 = A2 * (t3 - t) / (t3 - t1) + A3 * (t - t1) / (t3 - t1);
    return B1 * (t2 - t) / (t2 - t1) + B2 * (t - t1) / (t2 - t1);
  };
  for (int i = 0; i < segs; i++) {
    const CP &a = C(i - 1), &b = C(i), &c = C(i + 1), &d = C(i + 2);
    auto kn = [](const CP& p, const CP& q) { return std::max(0.05f, std::pow((p.x - q.x) * (p.x - q.x) + (p.z - q.z) * (p.z - q.z) + (p.y - q.y) * (p.y - q.y), 0.25f)); };
    F t0 = 0, t1 = t0 + kn(a, b), t2 = t1 + kn(b, c), t3 = t2 + kn(c, d);
    for (int q = 0; q < Q; q++) {
      F f = (F)q / Q, t = mix(t1, t2, f);
      P.push_back({cr(a.x, b.x, c.x, d.x, t0, t1, t2, t3, t), cr(a.y, b.y, c.y, d.y, t0, t1, t2, t3, t), cr(a.z, b.z, c.z, d.z, t0, t1, t2, t3, t)});
      F e = f * f * (3 - 2 * f);
      W.push_back(mix(b.hw, c.hw, e)), B.push_back(mix(b.bank, c.bank, e)), U.push_back(i + f);
    }
  }
  if (lp) P.push_back(P[0]), W.push_back(W[0]), B.push_back(B[0]), U.push_back((F)m);
  else P.push_back({C(m - 1).x, C(m - 1).y, C(m - 1).z}), W.push_back(C(m - 1).hw), B.push_back(C(m - 1).bank), U.push_back((F)(m - 1));
  L.assign(P.size(), 0);
  for (size_t i = 1; i < P.size(); i++) L[i] = L[i - 1] + ::len(P[i] - P[i - 1]);
  len = L.back();
  n = std::max(8, (int)std::lround(len / step));
  ds = len / (lp ? n : n - 1);
  s.assign(n, Smp());
  std::vector<F> bank(n);
  size_t j = 0;
  for (int i = 0; i < n; i++) {
    F a = i * ds;
    while (j + 2 < P.size() && L[j + 1] < a) j++;
    F f = L[j + 1] > L[j] ? sat((a - L[j]) / (L[j + 1] - L[j])) : 0;
    s[i].p = mix(P[j], P[j + 1], f), s[i].hw = mix(W[j], W[j + 1], f), bank[i] = mix(B[j], B[j + 1], f);
    s[i].fl = 0, s[i].surf = SF_ROAD, s[i].ml = s[i].mr = 4, s[i].line = 0;
  }
  cpS.assign(m + 1, 0);
  size_t q = 0;
  for (int i = 0; i <= m; i++) {
    while (q + 1 < U.size() && U[q] < i - 1e-4f) q++;
    cpS[i] = L[std::min(q, L.size() - 1)];
  }
  // 高さは、もう少しならす(段差の角をなくす)
  for (int it = 0; it < 6; it++) {
    std::vector<F> y(n);
    for (int i = 0; i < n; i++) y[i] = (s[wrap(i - 2)].p.y + s[wrap(i - 1)].p.y * 2 + s[i].p.y * 2 + s[wrap(i + 1)].p.y * 2 + s[wrap(i + 2)].p.y) / 8;
    for (int i = 0; i < n; i++) s[i].p.y = y[i];
  }
  for (int i = 0; i < n; i++) {
    V3 a = s[wrap(i - 1)].p, b = s[wrap(i + 1)].p;
    s[i].t = norm(b - a);
    V3 r = norm(cross(s[i].t, V3(0, 1, 0)));
    F bk = bank[i] * PI / 180;
    V3 up = norm(cross(r, s[i].t));
    s[i].r = norm(r * std::cos(bk) - up * std::sin(bk));
    s[i].n = norm(cross(s[i].r, s[i].t));
  }
  for (int i = 0; i < n; i++) {
    const int w = 3;
    V3 a = s[wrap(i - w)].t, b = s[wrap(i + w)].t;
    F ya = std::atan2(a.x, a.z), yb = std::atan2(b.x, b.z);
    s[i].k = -wrapA(yb - ya) / (2 * w * ds); // 右へ曲がると yaw は減る
  }
}

F Track::u2s(F u) const {
  int m = (int)cpS.size() - 1;
  if (loop) u = std::fmod(std::fmod(u, (F)m) + m, (F)m);
  int i = std::min(m - 1, std::max(0, (int)u));
  return mix(cpS[i], cpS[i + 1], u - i);
}

void Track::spans(const std::vector<Span>& sp) {
  for (const Span& q : sp) {
    F a = u2s(q.a), b = u2s(q.b);
    if (loop && b <= a) b += len;
    for (int i = (int)std::ceil(a / ds); i * ds <= b; i++) {
      Smp& e = s[wrap(i)];
      e.fl |= q.fl;
      if (q.surf >= 0) e.surf = q.surf;
      if (q.ml >= 0) e.ml = q.ml;
      if (q.mr >= 0) e.mr = q.mr;
    }
  }
  // 壁までの幅は、急に変わらないようにならす
  for (int it = 0; it < 4; it++) {
    std::vector<F> a(n), b(n);
    for (int i = 0; i < n; i++) a[i] = (s[wrap(i - 1)].ml + s[i].ml * 2 + s[wrap(i + 1)].ml) / 4, b[i] = (s[wrap(i - 1)].mr + s[i].mr * 2 + s[wrap(i + 1)].mr) / 4;
    for (int i = 0; i < n; i++) s[i].ml = a[i], s[i].mr = b[i];
  }
}

// 走りやすい線(道の幅の中で、なるべくゆるく曲がる線)。相手と、追いかけるアイテムが使う
void Track::racingLine() {
  std::vector<F> o(n, 0.f);
  const int steps[] = {24, 14, 8, 4};
  for (int st : steps)
    for (int it = 0; it < 160; it++)
      for (int i = 0; i < n; i++) {
        const Smp &a = s[wrap(i - st)], &b = s[wrap(i + st)], &c = s[i];
        V3 pa = a.p + a.r * o[wrap(i - st)], pb = b.p + b.r * o[wrap(i + st)], md = (pa + pb) * 0.5f;
        F lim = std::max(0.5f, c.hw - 2.0f);
        if (c.fl & (FL_GAP | FL_BRIDGE)) lim *= 0.6f;
        F tgt = dot(md - c.p, c.r);
        o[i] = clampf(mix(o[i], tgt, 0.45f), -lim, lim);
      }
  for (int i = 0; i < n; i++) s[i].line = o[i];
}

F Track::lineAt(F ss) const {
  F f = wrapS(ss) / ds;
  int i = (int)f;
  return mix(s[wrap(i)].line, s[wrap(i + 1)].line, f - i);
}
// 台 r から、速さ v・上向き vy で飛んだ人の胸が、飛び出しから x m 先で通る高さ(その場所の道の面から)
F Track::arcH(const Ramp& r, F d, F x, F v, F vy) const {
  F u = x / v;
  return pos(r.s1 - .01f, d).y + .8f + vy * u - .5f * FLY_G * u * u - pos(r.s1 + x, d).y;
}
V3 Track::pos(F ss, F d, F h) const {
  F f = wrapS(ss) / ds;
  int i = (int)f;
  const Smp &a = s[wrap(i)], &b = s[wrap(i + 1)];
  f -= i;
  V3 p = mix(a.p, b.p, f) + norm(mix(a.r, b.r, f)) * d;
  p.y += h + rampH(ss, d);
  return p;
}
F Track::yawAt(F ss) const {
  F f = wrapS(ss) / ds;
  int i = (int)f;
  V3 t = mix(s[wrap(i)].t, s[wrap(i + 1)].t, f - i);
  return std::atan2(t.x, t.z);
}

// p の近くの中心線の点を、hint の前後 win 個から探す。高さの差も見る(立体交差で、上と下をまちがえない)
void Track::locate(V3 p, int hint, int win, int& bi, F& ss, F& d) const {
  F best = 1e18f;
  bi = hint;
  int a = hint - win, b = hint + win;
  if (win * 2 >= n) a = 0, b = n - 1;
  for (int i = a; i <= b; i++) {
    const Smp& e = s[wrap(i)];
    F dx = p.x - e.p.x, dz = p.z - e.p.z, dy = p.y - e.p.y;
    F q = dx * dx + dz * dz + (dy > 3 || dy < -3 ? dy * dy * 2.5f : dy * dy * 0.3f);
    if (q < best) best = q, bi = i;
  }
  bi = wrap(bi);
  const Smp& e = s[bi];
  V3 v = p - e.p;
  F tl = std::sqrt(e.t.x * e.t.x + e.t.z * e.t.z), al = (v.x * e.t.x + v.z * e.t.z) / std::max(0.2f, tl);
  F rx = e.r.x, rz = e.r.z, rl = std::sqrt(rx * rx + rz * rz);
  d = (v.x * rx + v.z * rz) / std::max(0.2f, rl);
  al = clampf(al / std::max(0.2f, tl), -ds, ds);
  // 曲がっている所では、外側ほど1mぶんの点の間が広い
  al /= std::max(0.3f, 1 - d * e.k);
  if (!loop) { // 角を丸めた所では、点の間が ds より短い
    int q0 = wrap(bi - 1), q1 = wrap(bi + 1);
    F gx_ = s[q1].p.x - s[q0].p.x, gz_ = s[q1].p.z - s[q0].p.z, l = std::sqrt(gx_ * gx_ + gz_ * gz_);
    if (l > 0.1f) al *= ds * (q1 - q0) / l;
  }
  ss = bi * ds + clampf(al, -ds * 0.75f, ds * 0.75f);
  ss = loop ? wrapS(ss) : clampf(ss, 0, len);
}

F Track::rampH(F ss, F d, F* slope, int* kind) const {
  for (const Ramp& r : ramps) {
    F a = diff(r.s0, ss), L = r.s1 - r.s0;
    if (a < 0 || a > L || d < r.d0 || d > r.d1) continue;
    F u = a / L;
    if (slope) *slope = r.h * (0.3f + 1.4f * u) / L;
    if (kind) *kind = r.kind + 1;
    return r.h * (0.3f * u + 0.7f * u * u);
  }
  return 0;
}

void Track::terrainAlloc(F x0, F z0, F x1, F z1, F c) {
  gx = x0, gz = z0, gc = c;
  gw = (int)std::ceil((x1 - x0) / c) + 1, gh = (int)std::ceil((z1 - z0) / c) + 1;
  T.assign(gw * gh, 0), Td.assign(gw * gh, 99);
}
// natural: 自然の地形の高さ。道の近くは道の高さに合わせ、離れるほど自然の高さに戻す
void Track::terrainRoad(F (*natural)(F, F), F edge, F lo, F hi, F slope) {
  std::vector<F> sw(gw * gh, 0), sy(gw * gh, 0), md(gw * gh, 999.f);
  const F R = 46;
  int rc = (int)(R / gc) + 1;
  for (int i = 0; i < n; i++) {
    const Smp& e = s[i];
    bool br = e.fl & (FL_BRIDGE | FL_GAP | FL_TUNNEL);
    int cx = (int)((e.p.x - gx) / gc), cz = (int)((e.p.z - gz) / gc);
    for (int z = std::max(0, cz - rc); z <= std::min(gh - 1, cz + rc); z++)
      for (int x = std::max(0, cx - rc); x <= std::min(gw - 1, cx + rc); x++) {
        F dx = gx + x * gc - e.p.x, dz = gz + z * gc - e.p.z, D = std::sqrt(dx * dx + dz * dz) - e.hw;
        int o = z * gw + x;
        Td[o] = std::min(Td[o], D);
        if (br || D > R) continue;
        F lat = dx * e.r.x + dz * e.r.z; // 傾いた道(バンク)のふちの高さ
        F y = e.p.y + clampf(lat, -e.hw - 1, e.hw + 1) * e.r.y;
        F w = 1 / std::pow(std::max(D, 0.f) + 0.6f, 4.f);
        // 道の中では、近い点ほど強く
        if (D < 0) w *= 1 + 400 / (1 + dx * dx + dz * dz);
        sw[o] += w, sy[o] += w * y, md[o] = std::min(md[o], D);
      }
  }
  for (int z = 0; z < gh; z++)
    for (int x = 0; x < gw; x++) {
      int o = z * gw + x;
      F nat = natural(gx + x * gc, gz + z * gc);
      if (sw[o] <= 0 || md[o] > R - 2) { T[o] = nat; continue; }
      F ry = sy[o] / sw[o] - 0.14f, B = clampf(std::fabs(nat - ry) * slope, lo, hi);
      F w = smooth(edge, edge + B, md[o]);
      T[o] = mix(ry, nat, w * smooth(-1.f, 0.f, md[o] - edge + 1));
    }
}
F Track::terrain(F x, F z) const {
  if (gw < 2) return -99;
  F fx = clampf((x - gx) / gc, 0, gw - 1.001f), fz = clampf((z - gz) / gc, 0, gh - 1.001f);
  int xi = (int)fx, zi = (int)fz;
  fx -= xi, fz -= zi;
  const F* a = &T[zi * gw + xi];
  return mix(mix(a[0], a[1], fx), mix(a[gw], a[gw + 1], fx), fz);
}
F Track::roadDist(F x, F z) const {
  if (gw < 2) return 99;
  int xi = (int)clampf((x - gx) / gc + 0.5f, 0, gw - 1), zi = (int)clampf((z - gz) / gc + 0.5f, 0, gh - 1);
  return Td[zi * gw + xi];
}
V3 Track::terrainN(F x, F z) const {
  F e = gc * 0.6f;
  return norm(V3(terrain(x - e, z) - terrain(x + e, z), 2 * e, terrain(x, z - e) - terrain(x, z + e)));
}

// 場所 p の足もとの地面(道・ジャンプ台・地形・水)
Ground Track::ground(V3 p, int hint) const {
  Ground g;
  int i;
  F ss, d;
  locate(p, hint, 6, i, ss, d);
  const Smp& e = s[i];
  const F KERB = 0.7f;
  if (!loop) { // 行って終わりのコースは、道の外も同じ高さ(落ちない)
    V3 q = pos(ss, d);
    F sl = 0;
    rampH(ss, d, &sl);
    g.h = q.y, g.road = !(e.fl & FL_GAP) && d >= lo(e, -.3f) && d <= hi(e, -.3f), g.surf = e.surf, g.n = sl != 0 ? norm(e.n - e.t * sl) : e.n;
    return g;
  }
  if (!(e.fl & FL_GAP) && std::fabs(d) <= e.hw + KERB) {
    V3 q = pos(ss, d);
    if (q.y < p.y + 2.2f) {
      F sl = 0;
      rampH(ss, d, &sl);
      g.h = q.y, g.road = true, g.surf = e.surf;
      g.n = sl != 0 ? norm(e.n - e.t * sl) : e.n;
      return g;
    }
  }
  if (gw > 1) {
    F h = terrain(p.x, p.z);
    g.h = h, g.n = terrainN(p.x, p.z);
    g.surf = h < water - 0.4f ? SF_WATER : offSurf;
  }
  return g;
}

void Track::buildCells() {
  const F C = 8;
  cw = std::max(1, (int)((gw * gc) / C) + 1), ch = std::max(1, (int)((gh * gc) / C) + 1);
  cell.assign(cw * ch, {});
  for (size_t i = 0; i < solids.size(); i++) {
    const Solid& q = solids[i];
    for (int z = (int)((q.z - q.r - 1 - gz) / C); z <= (int)((q.z + q.r + 1 - gz) / C); z++)
      for (int x = (int)((q.x - q.r - 1 - gx) / C); x <= (int)((q.x + q.r + 1 - gx) / C); x++)
        if (x >= 0 && z >= 0 && x < cw && z < ch) cell[z * cw + x].push_back((int)i);
  }
}
