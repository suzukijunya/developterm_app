// 建物の部品: 窓・看板・店の中・エアコン・管・街灯・自動販売機
#include "city.h"

Fr City::side(F s, int sd, F d, F y) const {
  Fr f;
  V3 q = t.pos(s, sd * d), rr = t.at(s).r;
  rr.y = 0, rr = norm(rr);
  f.o = q, f.v = {0, 1, 0}, f.w = rr * (F)-sd, f.u = cross(f.v, f.w);
  if (y > -1e8f) f.o.y = y;
  return f;
}
Fr City::chord(F s0, F s1, int sd, F d) const {
  V3 a = t.pos(s0, sd * d), b = t.pos(s1, sd * d);
  a.y = b.y = 0;
  Fr f;
  f.o = sd < 0 ? a : b, f.u = norm(sd < 0 ? b - a : a - b), f.v = {0, 1, 0}, f.w = cross(f.u, f.v);
  return f;
}
// ほかの建物・道と重なるか
bool City::clash(const Lot& q, F gap) const {
  V3 uw = cross(q.u, V3(0, 1, 0));
  for (int i = 0; i < t.n; i += 2) {
    const Smp& e = t.s[i];
    if ((e.fl & FL_TUNNEL) && e.p.y < -3) continue;
    V3 d = e.p - q.c;
    F x = std::max(0.f, std::fabs(dot(d, q.u)) - q.a), z = std::max(0.f, std::fabs(dot(d, uw)) - q.b);
    F lim = e.hw + gap + (e.fl & FL_GAP ? 4 : 0);
    if (x * x + z * z < lim * lim) return true;
  }
  for (const Lot& o : lots) {
    V3 ow = cross(o.u, V3(0, 1, 0)), d = o.c - q.c;
    if (len2(d) > (q.a + q.b + o.a + o.b) * (q.a + q.b + o.a + o.b)) continue;
    auto sep = [&](V3 ax) {
      F ra = q.a * std::fabs(dot(q.u, ax)) + q.b * std::fabs(dot(uw, ax)), rb = o.a * std::fabs(dot(o.u, ax)) + o.b * std::fabs(dot(ow, ax));
      return std::fabs(dot(d, ax)) > ra + rb - 0.08f;
    };
    if (!sep(q.u) && !sep(uw) && !sep(o.u) && !sep(ow)) return true;
  }
  return false;
}

static const int OWN = TF_OWN | TF_OCC;
// 1階ぶんの壁。win は窓の穴(横の範囲)
void City::floorWall(const Fr& f, const LMap& L, F W, F vb, F fh, F sill, F head, const std::vector<std::pair<F, F>>& win, Mat w, RGBA c, bool reveal) {
  if (win.empty()) { m.rect(f, 0, W, vb, vb + fh, 0, w, c, &L, OWN); return; }
  F a = vb + sill, b = vb + head, x = 0;
  if (sill > 0) m.rect(f, 0, W, vb, a, 0, w, c, &L, OWN);
  m.rect(f, 0, W, b, vb + fh, 0, w, c, &L, OWN);
  for (auto& q : win) {
    m.rect(f, x, q.first, a, b, 0, w, c, &L, OWN), x = q.second;
    if (!reveal) continue;
    const F D = 0.13f;
    m.face(f.top(), q.first, q.second, 0, D, a, w, c, L, q.first, q.second, a - .1f, a, TF_OCC);
    m.face(f.bottom(), q.first, q.second, -D, 0, -b, w, c, L, q.first, q.second, b, b + .1f, TF_OCC);
    m.face(f.right(), 0, D, a, b, q.first, w, c, L, q.first - .1f, q.first, a, b, TF_OCC);
    m.face(f.left(), -D, 0, a, b, -q.second, w, c, L, q.second, q.second + .1f, a, b, TF_OCC);
  }
  m.rect(f, x, W, a, b, 0, w, c, &L, OWN);
}
void City::window(const Fr& f, const LMap& L, F u0, F u1, F vb, F sill, F head, int panes, RGBA fr, int hex, F lum) {
  Fr g = f.at(0, vb, 0);
  LMap K = shiftL(L, 0, vb);
  RGBA c = lum > 0 ? lumA(hex, lum) : rgb(0x0c1016, 0);
  if (lum > 0 && c.a < 1) c.a = 1;
  m.rect(g, u0, u1, sill, head, -0.12f, M_WINDOW, c, &K, OWN);
  const F q = 0.028f;
  auto bar = [&](F a0, F a1, F b0, F b1, int faces) { m.box(g, a0, a1, b0, b1, -0.12f, -0.055f, M_PAINT, fr, faces, &K, 0); };
  bar(u0, u1, sill, sill + q * 1.6f, 1 | 8), bar(u0, u1, head - q * 1.6f, head, 1 | 16);
  for (int i = 0; i <= panes; i++) {
    F x = mix(u0 + q, u1 - q, (F)i / panes);
    bar(x - q, x + q, sill, head, 7);
  }
}
void City::ac(const Fr& f, const LMap& L, F u, F v, F w) {
  RGBA c = rgb(r.i(3) ? 0xc9c8c0 : 0xa8a69c, 150);
  m.box(f, u, u + .8f, v, v + .58f, w, w + .3f, M_PAINT, c, 31, &L, 0);
  // 羽根の丸い口
  V3 o = f.p(u + .29f, v + .29f, w + .304f);
  uint32_t k = m.vert(o, f.w, M_PAINT, rgb(0x15171a, 120), 0, 0);
  F x = L.x + (u + .29f - L.a0) * L.k, y = L.y + (v + .29f - L.b0) * L.l;
  auto lm = [&](uint32_t i) { if (!L.probe()) m.v[i].lu = (uint16_t)(x * 16), m.v[i].lv = (uint16_t)(y * 16); };
  lm(k);
  for (int i = 0; i <= 12; i++) {
    F a = TAU * i / 12;
    uint32_t j = m.vert(o + f.u * (std::cos(a) * .24f) + f.v * (std::sin(a) * .24f), f.w, M_PAINT, rgb(0x2a2d31, 120), 0, 0);
    lm(j);
    if (i) m.tri(k, j - 1, j, 0);
  }
  for (int i = 0; i < 4; i++) m.box(f, u + .05f, u + .53f, v + .1f + i * .11f, v + .113f + i * .11f, w + .3f, w + .315f, M_PAINT, c, 1 | 8, &L, 0);
}
void City::pipe(const Fr& f, const LMap& L, F u, F v0, F v1, RGBA c) {
  m.box(f, u - .045f, u + .045f, v0, v1, .03f, .12f, M_PAINT, c, 7, &L, 0);
  for (F y = v0 + 1; y < v1; y += 2.6f) m.box(f, u - .07f, u + .07f, y, y + .05f, 0, .135f, M_PAINT, c, 15, &L, 0);
}
// 縦の袖看板(壁からつき出す。両面)
void City::vsign(const Fr& f, const LMap& L, F u, F v0, int id, F w0, F lum) {
  const SignDef& s = SIGNS[id];
  F W = s.wm, H = W * s.h / s.w, T = .12f;
  RGBA c = rgb(r.i(2) ? 0x2b2d31 : 0xb9bcc0, 110);
  m.box(f, u - T, u + T, v0 - .03f, v0 + H + .03f, w0, w0 + W, M_PAINT, c, 1 | 8 | 16, &L, TF_OCC);
  m.sign(f.right(), -w0 - W, -w0, v0, v0 + H, u + T + .002f, id, 4.2f * lum, 6.5f * lum);
  m.sign(f.left(), w0, w0 + W, v0, v0 + H, -(u - T - .002f), id, 4.2f * lum, 6.5f * lum);
  for (F y : {v0 + H * .15f, v0 + H * .85f}) m.box(f, u - .03f, u + .03f, y, y + .06f, 0, w0, M_PAINT, rgb(0x3a3c40), 1 | 2 | 4 | 8 | 16, &L, 0);
}
// 正面の横の看板。幅に合う大きさで、まん中に
void City::hsign(const Fr& f, const LMap& L, F u0, F u1, F v, int id, F w, F lum) {
  const SignDef& s = SIGNS[id];
  F W = u1 - u0, H = W * s.h / s.w;
  if (H > 1.5f) { F k = 1.5f / H, c = (u0 + u1) / 2; W *= k, H = 1.5f, u0 = c - W / 2, u1 = c + W / 2; }
  m.box(f, u0 - .04f, u1 + .04f, v - .04f, v + H + .04f, 0, w, M_PAINT, rgb(0x33353a, 110), 2 | 4 | 8 | 16, &L, TF_OCC);
  m.sign(f, u0, u1, v, v + H, w + .002f, id, 4.2f * lum, 6.0f * lum);
}
void City::lantern(V3 p, int id, F yaw, F sc) {
  const SignDef& s = SIGNS[id];
  const F H = .62f * sc, R = .21f * sc;
  const int N = 12, Q = 6;
  RGBA c = lumA(0xffffff, 3.4f * s.lum);
  uint32_t b = (uint32_t)m.v.size();
  for (int j = 0; j <= Q; j++) {
    F v = (F)j / Q, y = (v - .5f) * H, rr = R * (0.55f + 0.45f * std::sin(PI * v));
    for (int i = 0; i <= N; i++) {
      F a = yaw + TAU * i / N, tu = std::fmod((F)i / N * 2 + 1e-4f, 1.0001f);
      if (i == N) tu = 1;
      V3 n(std::sin(a), 0, std::cos(a));
      m.vert(p + n * rr + V3(0, y, 0), n, M_SIGN, c, s.x + 1 + tu * (s.w - 2), s.y + s.h - 1 - v * (s.h - 2));
    }
  }
  for (int j = 0; j < Q; j++)
    for (int i = 0; i < N; i++) {
      uint32_t q = b + j * (N + 1) + i;
      m.tri(q, q + 1, q + N + 2, TF_OCC | TF_LIGHT), m.tri(q, q + N + 2, q + N + 1, TF_OCC | TF_LIGHT);
    }
  F k = 5.5f * s.lum;
  for (int i = 0; i < 4; i++) {
    F a = yaw + i * PI / 2;
    V3 n(std::sin(a), 0, std::cos(a)), u = cross(V3(0, 1, 0), n);
    m.lights.push_back({p + n * (R + .02f) - u * (R * .7f) - V3(0, H * .42f, 0), u * (R * 1.4f), V3(0, H * .84f, 0), s.r * k, s.g * k, s.b * k});
  }
}
void City::lamp(const Fr& f, F H, F arm, int hex, F lum) {
  RGBA c = rgb(0x2e3338, 90);
  m.cyl(f.p(0, 0, 0), f.p(0, .5f, 0), .11f, .09f, 8, M_PAINT, c, 0, false);
  m.cyl(f.p(0, .5f, 0), f.p(0, H - .5f, 0), .075f, .05f, 8, M_PAINT, c, 0, false);
  std::vector<V3> p;
  for (int i = 0; i <= 6; i++) { F a = i / 6.f * PI / 2; p.push_back(f.p(0, H - .5f + std::sin(a) * .5f, (1 - std::cos(a)) * .5f)); }
  p.push_back(f.p(0, H, arm));
  m.tube(p, .045f, 6, M_PAINT, c);
  Fr h = f.at(0, H, arm);
  m.box(h, -.14f, .14f, -.05f, .07f, -.1f, .62f, M_PAINT, rgb(0x54595f, 90), 1 | 2 | 4 | 8, &PROBE, 0);
  m.emit(h.bottom(), -.11f, .11f, -.06f, .58f, .052f, hex, 46, lum);
}
void City::vending(const Fr& f, F u, int id) {
  const SignDef& s = SIGNS[id];
  const F W = 1.05f, H = W * s.h / s.w, D = .72f;
  int body[] = {0xb01012, 0x123f90, 0xd4d6d8};
  int k = id - signId("vend_red");
  m.box(f, u, u + W, .04f, H + .04f, 0, D, M_PAINT, rgb(body[k < 0 || k > 2 ? 2 : k], 70), 2 | 4 | 8, nullptr, TF_OCC, 3);
  m.sign(f, u, u + W, .04f, H + .04f, D + .002f, id, 4.4f, 7.0f);
}

// 店(1階の正面と、ガラスの奥の部屋)。f: 建物の左下のかど。開口は 0.28〜W-0.28
void City::shop(const Fr& f, const LMap& L, F W, F H, F dp, int kind) {
  const F a = .28f, b = W - .28f, V = .12f;
  RGBA pil = rgb(0x3b3d42, 110);
  m.box(f, 0, a, 0, H, 0, .03f, M_PAINT, pil, 3, &L, 0), m.box(f, b, W, 0, H, 0, .03f, M_PAINT, pil, 5, &L, 0);
  if (kind == 8) { // 閉まったシャッター
    m.rect(f, a, b, 0, H, -.12f, M_SHUTTER, rgb(r.i(2) ? 0x9aa09f : 0x7d8a92), &L, OWN);
    m.box(f, a, b, H - .3f, H, -.12f, 0, M_PAINT, rgb(0x6c7378), 1 | 16, &L, 0);
    if (r.f() < .7f) { F x = r.r(a + .3f, b - 1.1f); m.sign(f, x, x + .7f, 1.0f, 1.98f, -.1f, signId("poster0") + r.i(4), 1, 0, false, &L); }
    return;
  }
  struct K { int hex; F lum, bake; int wall, floor, ceil; const char* back; const char* mid; };
  static const K T[] = {
      {0xf6fbff, 26, 15, 0xf2f2ee, 0xd8d8d2, 0xf4f4f2, "sh_drink", "sh_snack"},   // 0 コンビニ
      {0xffbe78, 16, 9, 0xb98a5a, 0x5c4433, 0xd9c2a0, "menu", nullptr},           // 1 ラーメン
      {0xffa850, 13, 8, 0x8a5a34, 0x4a3426, 0xa88058, "sh_bar", nullptr},          // 2 居酒屋
      {0xffffff, 26, 14, 0xf6f4e8, 0xdcdcd6, 0xf6f6f2, "sh_drug", "sh_drug"},     // 3 薬
      {0xff9ae0, 18, 11, 0x5a2a86, 0x33304a, 0x3a2458, "sh_claw", "sh_claw"},     // 4 ゲームセンター
      {0xfff0d0, 24, 13, 0xc8a050, 0x8a2030, 0xf0d890, "sh_slot", "sh_slot"},     // 5 パーラー
      {0xffe6c8, 17, 9, 0xe8e0d4, 0xa88a66, 0xeeeae2, "sh_cloth", "sh_cloth"},    // 6 服
      {0xffd8a0, 13, 7, 0xb89870, 0x6a4c34, 0xd8c8a8, "sh_book", "sh_book"},      // 7 本
      {}, {0xffcf98, 14, 8, 0xa87a50, 0x6a4a34, 0xc8a880, "sh_bar", nullptr},     // 9 喫茶
      {0xf4f8ff, 15, 8, 0xc8ccd0, 0x9a9ca0, 0xe4e6e8, nullptr, nullptr},          // 10 ロビー
      {0xfff2e0, 19, 10, 0xf0ece0, 0xb0a894, 0xf2f0ea, "sh_drug", "sh_cloth"},    // 11 雑貨
  };
  const K& k = T[kind];
  // 部屋
  m.rect(f.top(), a, b, 0, dp, V, M_FLOOR, rgb(k.floor, 60), nullptr, OWN, 2);
  m.rect(f.bottom(), a, b, -dp, 0, -H, M_PAINT, rgb(k.ceil, 200), nullptr, OWN, 2);
  m.rect(f, a, b, V, H, -dp, M_PAINT, rgb(k.wall, 190), nullptr, OWN, 2);
  m.rect(f.left(), -dp, 0, V, H, -b, M_PAINT, rgb(k.wall, 190), nullptr, OWN, 2);
  m.rect(f.right(), 0, dp, V, H, a, M_PAINT, rgb(k.wall, 190), nullptr, OWN, 2);
  m.box(f, a, b, 0, V, -.3f, 0, M_CONC, rgb(0x8c8c88), 1 | 8, &L, 0);
  // 天井の明かり
  int nl = std::max(1, (int)((b - a) / 2.1f)), nr = dp > 4 ? 2 : 1;
  for (int j = 0; j < nr; j++)
    for (int i = 0; i < nl; i++) {
      F x = mix(a, b, (i + .5f) / nl), z = -mix(.6f, dp - .3f, (j + .5f) / nr);
      m.emit(f.bottom(), x - .6f, x + .6f, z - .14f, z + .14f, -(H - .02f), k.hex, k.lum, k.bake);
    }
  // 奥の棚
  auto prop = [&](F u, F v0, F w, const char* nm, F ww, F dpt) {
    int id = signId(nm);
    F hh = ww * SIGNS[id].h / SIGNS[id].w;
    if (dpt > 0) m.box(f, u, u + ww, v0, v0 + hh, w - dpt, w, M_PAINT, rgb(0xb8babc, 150), 2 | 4 | 8, &PROBE, TF_OCC);
    m.sign(f, u, u + ww, v0, v0 + hh, w + .003f, id, 1, 0, false);
  };
  if (k.back) {
    if (kind == 1) {
      F ww = std::min(2.4f, b - a - .4f);
      prop((a + b) / 2 - ww / 2, 1.55f, -dp + .03f, "menu", ww, 0);
    } else
      for (F u = a + .1f; u + 1.7f < b; u += 1.72f) prop(u, V, -dp + .5f, k.back, 1.7f, .48f);
  }
  if (k.mid) {
    F z = kind == 4 || kind == 5 ? -1.1f : -std::min(2.0f, dp * .5f);
    for (F u = a + .5f; u + 1.5f < b - .9f; u += kind == 4 ? 1.75f : 1.56f) {
      if (kind == 0 && r.f() < .2f) continue;
      prop(u, V, z, k.mid, kind == 4 ? 1.7f : 1.5f, .6f);
    }
  }
  if (kind == 1 || kind == 2 || kind == 9) { // カウンターと丸いす
    m.box(f, a + .5f, b - .3f, V, 1.05f, -dp * .55f - .45f, -dp * .55f, M_WOOD, rgb(0x8a5a36), 31, nullptr, TF_OCC, 2);
    for (F u = a + .9f; u < b - .6f; u += .72f) m.cyl(f.p(u, V, -dp * .55f + .42f), f.p(u, .72f, -dp * .55f + .42f), .05f, .17f, 8, M_PAINT, rgb(0x7a1f18, 90), 0);
    const char* no[] = {"no_ramen", "no_sake", "no_sushi", "no_oden"};
    int id = signId(kind == 1 ? no[0] : no[r.i(4)]);
    F ww = std::min(2.2f, b - a - .2f), hh = ww * SIGNS[id].h / SIGNS[id].w, u = kind == 9 ? 0 : r.r(a, b - ww);
    if (kind != 9) m.sign(f, u, u + ww, H - hh - .05f, H - .05f, .06f, id, 1, 0, false), m.cyl(f.p(u - .1f, H - .05f, .06f), f.p(u + ww + .1f, H - .05f, .06f), .015f, .015f, 6, M_PAINT, rgb(0x5a4030), 0);
  }
  if (kind == 10) m.box(f, a + 1, a + 3.4f, V, 1.15f, -dp + .4f, -dp + 1.1f, M_GRANITE, rgb(0x8a8a90), 31, nullptr, TF_OCC, 2);
  // 正面のガラスと枠
  RGBA fr = kind == 1 || kind == 2 ? rgb(0x4e3018, 140) : rgb(r.i(2) ? 0x9ea2a6 : 0x26282b, 90);
  Mat fm = kind == 1 || kind == 2 ? M_WOOD : M_PAINT;
  int np = std::max(2, (int)((b - a) / (kind == 2 || kind == 1 ? .95f : 1.35f)));
  int open = kind == 8 ? -1 : r.i(np); // 開いている戸
  const F g = -.16f;
  for (int i = 0; i <= np; i++) { F x = mix(a + .03f, b - .03f, (F)i / np); m.box(f, x - .03f, x + .03f, V, H, g - .03f, g + .04f, fm, fr, 7, &L, 0); }
  m.box(f, a, b, H - .07f, H, g - .03f, g + .04f, fm, fr, 1 | 16, &L, 0), m.box(f, a, b, V, V + .09f, g - .03f, g + .04f, fm, fr, 1 | 8, &L, 0);
  if (kind == 1 || kind == 2) // 格子の戸
    for (int i = 0; i < np; i++)
      if (i != open) for (int j = 1; j < 5; j++) { F y = mix(V + .1f, H - .1f, j / 5.f), x0 = mix(a, b, (F)i / np), x1 = mix(a, b, (i + 1.f) / np); m.box(f, x0, x1, y - .012f, y + .012f, g, g + .03f, fm, fr, 1 | 8 | 16, &L, 0); }
  for (int i = 0; i < np; i++)
    if (i != open) m.rect(f, mix(a + .03f, b - .03f, (F)i / np), mix(a + .03f, b - .03f, (i + 1.f) / np), V, H, g, M_GLASS, rgb(0xffffff, 0), &L, 0);
  if (r.f() < .5f) { int id = signId("poster0") + r.i(4), i = (open + 1) % np; F x = mix(a, b, (i + .5f) / np); m.sign(f, x - .3f, x + .3f, 1.1f, 1.95f, g + .02f, id, 1, 0, false, &L); }
}
