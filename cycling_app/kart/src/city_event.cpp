// レースの飾り: ジャンプ台・ダッシュ板・光の線・投光器・曲がり角の矢印。それと、建物の横の壁の飾り
#include "city.h"
static const int OWN = TF_OWN | TF_OCC;
static V3 lin3(int h) { auto q = [](int c) { return std::pow((c & 255) / 255.f, 2.2f); }; return {q(h >> 16), q(h >> 8), q(h)}; }
static void light(MB& m, V3 p, V3 e1, V3 e2, V3 up, V3 c) { if (dot(cross(e1, e2), up) < 0) std::swap(e1, e2); m.lights.push_back({p, e1, e2, c.x, c.y, c.z}); }

void City::ledLine(int i0, int i1, int sd, F d, F y0, F y1, int hex, F lum, F bake) {
  V3 c = lin3(hex) * bake;
  for (int i = i0; i < i1; i += 2) {
    const Smp &p = t.s[t.wrap(i)], &q = t.s[t.wrap(i + 2)];
    V3 a = p.p + p.r * (sd * (p.hw + d)), b = q.p + q.r * (sd * (q.hw + d));
    if (sd > 0) std::swap(a, b);
    m.quad(a + V3(0, y0, 0), b + V3(0, y0, 0), b + V3(0, y1, 0), a + V3(0, y1, 0), M_EMIT, lumA(hex, lum), 0, 0, 1, 1, PROBE, 0, 0, 0, 0, TF_OCC | TF_LIGHT);
    m.lights.push_back({a + V3(0, y0, 0), b - a, V3(0, y1 - y0, 0), c.x, c.y, c.z});
  }
}
// 投光器: 高い柱の上の、6つの強い明かり。f: 柱の足もと(w が道のほう)
void City::tower(const Fr& f, F H, F tilt, int hex, F bake) {
  RGBA c = rgb(0x8f969c, 90);
  m.box(f, -.55f, .55f, 0, .55f, -.55f, .55f, M_CONC, rgb(0xa2a39e), 1 | 2 | 4 | 8 | 32, nullptr, TF_OCC, 2);
  V3 a[3];
  for (int i = 0; i < 3; i++) { F q = i * TAU / 3; a[i] = f.p(std::sin(q) * .24f, 0, std::cos(q) * .24f); m.cyl(a[i] + V3(0, .5f, 0), a[i] + V3(0, H, 0), .032f, .026f, 5, M_METAL, c, 0, false); }
  for (F y = .6f; y + .8f < H; y += .8f) for (int i = 0; i < 3; i++) m.cyl(a[i] + V3(0, y, 0), a[(i + 1) % 3] + V3(0, y + .8f, 0), .014f, .014f, 4, M_METAL, c, 0, false);
  Fr h = f.at(0, H + .2f, .2f);
  F cs = std::cos(tilt), sn = std::sin(tilt);
  h.w = f.w * cs - f.v * sn, h.v = f.v * cs + f.w * sn;
  m.box(h, -1.5f, 1.5f, -.75f, .75f, -.16f, 0, M_PAINT, rgb(0x2b2f34, 100), 2 | 4 | 8 | 16 | 32, &PROBE, 0);
  for (int j = 0; j < 2; j++)
    for (int i = 0; i < 3; i++) {
      F u = -.96f + i * .96f, v = -.35f + j * .7f;
      m.box(h, u - .42f, u + .42f, v - .3f, v + .3f, 0, .1f, M_PAINT, rgb(0x3c4147, 80), 2 | 4 | 8 | 16, &PROBE, 0);
      m.emit(h, u - .37f, u + .37f, v - .25f, v + .25f, .08f, hex, 58, bake);
    }
}
void City::ramps() {
  for (const Ramp& r : t.ramps) {
    bool big = r.kind == 1;
    F L = r.s1 - r.s0, W = r.d1 - r.d0;
    int n = (int)std::ceil(L / .75f), nc = big ? 4 : 2;
    auto P = [&](F u, F d, bool top) { F s = mix(r.s0, r.s1, u); V3 q = t.pos(s, d); q.y -= t.rampH(s, d); if (top) q.y += r.h * (.3f * u + .7f * u * u) + .012f; return q; };
    LMap M = m.alloc(W, L, 4, r.d0, 0), S = m.alloc(L, r.h, 3);
    RGBA neon = lumA(big ? 0xffb020 : 0x2fd6ff, big ? 13 : 10);
    F md = (r.d0 + r.d1) / 2;
    for (int k = 0; k < n; k++) {
      F u0 = (F)k / n, u1 = (k + 1.f) / n, s0 = u0 * L, s1 = u1 * L;
      for (int j = 0; j < nc; j++) {
        F a = mix(r.d0, r.d1, (F)j / nc), b = mix(r.d0, r.d1, (j + 1.f) / nc);
        m.quad(P(u0, a, 1), P(u0, b, 1), P(u1, b, 1), P(u1, a, 1), M_NEON, neon, a - md, s0, b - md, s1, M, a, s0, b, s1, OWN);
      }
      V3 e1 = P(u1, md, 1) - P(u0, md, 1);
      light(m, P(u0, r.d0, 1) + V3(0, .02f, 0), t.at(r.s0).r * W, e1, V3(0, 1, 0), lin3(big ? 0xffb020 : 0x2fd6ff) * (big ? 5.f : 4.f));
      for (int sd : {-1, 1}) { // 横の面(黄色と黒)
        F d = sd < 0 ? r.d0 : r.d1;
        V3 A = P(u0, d, 0), B = P(u1, d, 0), C = P(u1, d, 1), D = P(u0, d, 1);
        RGBA c = k & 1 ? rgb(0x16171a, 110) : rgb(0xe8b41c, 110);
        if (sd > 0) m.quad(A, B, C, D, M_PAINT, c, 0, 0, 1, 1, S, s0, 0, s1, r.h, OWN); else m.quad(B, A, D, C, M_PAINT, c, 0, 0, 1, 1, S, s1, 0, s0, r.h, OWN);
      }
    }
    // うしろの面と、ふちの光
    V3 A = P(1, r.d0, 0), B = P(1, r.d1, 0), C = P(1, r.d1, 1), D = P(1, r.d0, 1);
    m.quad(B, A, D, C, M_PAINT, rgb(0x202327, 120), 0, 0, W, r.h, m.alloc(W, r.h, 2), 0, 0, W, r.h, OWN);
    m.tube({D, C}, .035f, 6, M_EMIT, lumA(0xffffff, 26));
    for (F d : {r.d0, r.d1}) { std::vector<V3> p; for (int k = 0; k <= n; k++) p.push_back(P((F)k / n, d, 1)); m.tube(p, .028f, 6, M_EMIT, lumA(big ? 0xffd060 : 0x9ff0ff, 20)); }
    if (!big) continue;
    // 飛ぶ所の門: 矢印の画面と、前とうしろを照らす投光器
    Fr f;
    const Smp& e = t.at(r.s1);
    f.w = norm(V3(-e.t.x, 0, -e.t.z)), f.u = cross(f.v, f.w), f.o = e.p;
    F X = e.hw + .62f, Y = 7.6f;
    for (int s : {-1, 1}) {
      m.box(f, s * X - .16f, s * X + .16f, -1, Y + 2.2f, -.16f, .16f, M_PAINT, rgb(0xd8a818, 100), 1 | 2 | 4 | 32, &PROBE, TF_OCC);
      for (int k = 0; k < 9; k++) m.box(f, s * X - .17f, s * X + .17f, k * 1.0f, k + .5f, -.17f, .17f, M_PAINT, rgb(0x17181a, 100), 1 | 2 | 4 | 32, &PROBE, 0);
    }
    m.box(f, -X, X, Y, Y + 2.1f, -.25f, .25f, M_PAINT, rgb(0x17191d, 80), 63, nullptr, TF_OCC, 1.5f);
    int id = signId("led_arrow");
    for (int k = -2; k <= 2; k++) m.sign(f, k * 2.95f - 1.4f, k * 2.95f + 1.4f, Y + .26f, Y + .26f + 2.8f * 540 / 960, .26f, id, 4.6f, 9);
    for (int bk = 0; bk < 2; bk++) {
      Fr g = bk ? f.back() : f;
      g.o = f.o + V3(0, Y + 2.35f, 0);
      F tl = bk ? .42f : .72f;
      Fr h = g;
      h.w = g.w * std::cos(tl) - g.v * std::sin(tl), h.v = g.v * std::cos(tl) + g.w * std::sin(tl);
      for (F u : {-5.4f, -2.7f, 0.f, 2.7f, 5.4f}) m.box(h, u - .5f, u + .5f, -.3f, .3f, .1f, .3f, M_PAINT, rgb(0x30343a, 90), 2 | 4 | 8 | 16 | 32, &PROBE, 0), m.emit(h, u - .44f, u + .44f, -.25f, .25f, .29f, 0xeaf2ff, 58, 300);
    }
  }
}
void City::pads() {
  for (const Pad& p : t.pads) {
    const Smp& e = t.at(p.s);
    F y = e.fl & FL_FLOOD ? .125f : .02f;
    LMap L = m.alloc(p.hw * 2, p.hl * 2, 4, -p.hw, -p.hl);
    const int n = 4;
    for (int k = 0; k < n; k++) {
      F a = mix(-p.hl, p.hl, (F)k / n), b = mix(-p.hl, p.hl, (k + 1.f) / n);
      V3 A = t.pos(p.s + a, p.d - p.hw, y), B = t.pos(p.s + a, p.d + p.hw, y), C = t.pos(p.s + b, p.d + p.hw, y), D = t.pos(p.s + b, p.d - p.hw, y);
      m.quad(A, B, C, D, M_NEON, lumA(0xff7a18, 15), -p.hw, a, p.hw, b, L, -p.hw, a, p.hw, b, TF_OWN);
      light(m, A + V3(0, .02f, 0), B - A, D - A, V3(0, 1, 0), lin3(0xff7a18) * 6.f);
    }
    for (F d : {p.d - p.hw - .05f, p.d + p.hw + .05f}) { std::vector<V3> q; for (int k = 0; k <= 4; k++) q.push_back(t.pos(p.s + mix(-p.hl, p.hl, k / 4.f), d, y + .02f)); m.tube(q, .03f, 5, M_EMIT, lumA(0xffc060, 18)); }
  }
}
void City::event() {
  ramps(), pads();
  // 高架と坂の、壁の上の光の線
  for (int i = 0; i + 8 <= t.n; i += 8) {
    const Smp& s = t.s[t.wrap(i + 4)];
    if (s.surf == SF_DECK && !(t.s[t.wrap(i + 8)].fl & FL_GAP) && t.s[t.wrap(i)].surf == SF_DECK) for (int sd : {-1, 1}) ledLine(i, i + 8, sd, .487f, .80f, .855f, sd < 0 ? 0x18d8ff : 0xff2f9a, 13, 26);
    if ((s.fl & FL_TUNNEL) && (t.s[t.wrap(i + 8)].fl & FL_TUNNEL)) { // 地下道: 光の輪(色が少しずつ変わる)
      F q = (F)(i % 96) / 96;
      int col = q < .34f ? 0xff2f9a : q < .67f ? 0x7a4aff : 0x18d8ff;
      const Smp& e = t.s[t.wrap(i + 4)];
      F W = e.hw + .66f, H = 4.42f;
      V3 a = e.p - e.r * W, b = e.p + e.r * W, U(0, H, 0), w = e.t * .1f;
      m.tube({a + V3(0, .05f, 0), a + U}, .035f, 5, M_EMIT, lumA(col, 16)), m.tube({b + V3(0, .05f, 0), b + U}, .035f, 5, M_EMIT, lumA(col, 16)), m.tube({a + U, b + U}, .035f, 5, M_EMIT, lumA(col, 16));
      V3 c = lin3(col) * 30.f;
      light(m, a + e.r * .05f, U, w, e.r, c), light(m, b - e.r * .05f, U, w, -e.r, c), light(m, a + U - V3(0, .05f, 0), b - a, w, V3(0, -1, 0), c);
    }
  }
  // 投光器
  struct Tw { F u; int sd; F off, H, tilt; int hex; };
  const Tw T[] = {{38.7f, -1, 2.6f, 10, .62f, 0xfff0dc}, {39.4f, -1, 2.6f, 10, .62f, 0xeaf2ff}, {40.1f, -1, 2.6f, 10, .62f, 0xfff0dc}, {0.75f, 1, 2.2f, 10, .6f, 0xeaf2ff}, {24.1f, -1, 3.2f, 10, .55f, 0xeaf2ff}, {24.35f, 1, 3.2f, 10, .55f, 0xeaf2ff}, {26.0f, -1, 3.0f, 9, .6f, 0xffe6c4}, {28.4f, 1, 3.0f, 9, .6f, 0xd8ecff}, {30.4f, -1, 3.0f, 9, .6f, 0xffe6c4}, {31.6f, 1, 3.0f, 10, .6f, 0xeaf2ff}, {37.7f, 1, 3.0f, 10, .6f, 0xeaf2ff}};
  for (const Tw& w : T) { F s = t.u2s(w.u); Fr f = side(s, w.sd, t.at(s).hw + w.off, w.u > 24.5f && w.u < 31 ? .05f : .1f); tower(f, w.H, w.tilt, w.hex, 210); }
  // 曲がり角の外側の矢印の板
  auto arrows = [&](F u0, F u1, int sd, F gap, F y, F off) {
    int id = signId("led_arrow");
    for (F s = t.u2s(u0); s < t.u2s(u1); s += gap) {
      Fr f = side(s, sd, t.at(s).hw + off);
      F w = 2.6f, h = w * 540 / 960;
      m.box(f, -w / 2 - .08f, w / 2 + .08f, y - .08f, y + h + .08f, -.14f, 0, M_PAINT, rgb(0x202226, 90), 1 | 2 | 4 | 8 | 16 | 32, &PROBE, TF_OCC);
      m.sign(f, -w / 2, w / 2, y, y + h, .004f, id, 4.4f, 8, true, nullptr, sd < 0);
      for (F x : {-1.f, 1.f}) m.box(f, x - .04f, x + .04f, -.2f, y, -.12f, -.05f, M_PAINT, rgb(0x4a4f55, 90), 7, &PROBE, 0);
    }
  };
  arrows(38.35f, 40.3f, -1, 7, 1.25f, 1.25f), arrows(4.0f, 5.5f, 1, 9, 1.25f, 1.25f), arrows(30.2f, 31.3f, -1, 8, 1.2f, 1.7f), arrows(24.9f, 25.9f, 1, 8, 1.2f, 1.7f);
}
// 建物の横の壁: となりがなくて、道から見える所に、窓・管・エアコン・大きな看板をつける
void City::wallDeco() {
  static const char* B[] = {"led_gel", "led_race", "led_wave", "led_weather", "n_lucky", "n_ame"};
  size_t n = walls.size();
  for (size_t i = 0; i < n; i++) {
    Fr f = walls[i].f;
    F W = walls[i].W, H = walls[i].H;
    int open = 0;
    for (int k = 0; k < 3; k++) {
      V3 p = f.p(W * (.2f + .3f * k), 0, 1.6f);
      bool in = false;
      for (const Lot& o : lots) { V3 d = p - o.c, ow = cross(o.u, V3(0, 1, 0)); if (std::fabs(dot(d, o.u)) < o.a && std::fabs(dot(d, ow)) < o.b) { in = true; break; } }
      if (!in) open++;
    }
    if (open < 2) continue;
    V3 c = f.p(W / 2, 0, 0);
    F best = 1e9f;
    V3 q;
    for (int k = 0; k < t.n; k += 3) { F d = (t.s[k].p.x - c.x) * (t.s[k].p.x - c.x) + (t.s[k].p.z - c.z) * (t.s[k].p.z - c.z); if (d < best) best = d, q = t.s[k].p; }
    if (best > 55 * 55 || dot(norm(q - c), f.w) < -.15f) continue;
    // 階段の窓と管
    for (F y = 3.6f; y + 1.6f < H; y += 3.1f) window(f, PROBE, W * .5f - .45f, W * .5f + .45f, y, .5f, 1.5f, 1, rgb(0x50555a, 90), 0xdfeaff, r.f() < .55f ? 1.8f : 0);
    pipe(f, PROBE, .25f, 0, H, rgb(0x84867f));
    pipe(f, PROBE, W - .3f, 0, H * .9f, rgb(0x74766f));
    for (F y = 3; y + 1 < H; y += 3.1f) if (r.f() < .45f) ac(f, PROBE, r.i(2) ? W * .1f : W * .72f, y, .03f);
    if (H > 9 && W > 5 && r.f() < .62f) { // 大きな看板
      int id = signId(B[r.i(6)]);
      bool tall = SIGNS[id].h > 400;
      F ww = std::min(W - .8f, tall ? 6.4f : 7.5f), hh = ww * SIGNS[id].h / SIGNS[id].w, x = (W - ww) / 2, y = std::min(H - hh - .6f, tall ? 5.0f : 7.0f);
      m.box(f, x - .12f, x + ww + .12f, y - .12f, y + hh + .12f, 0, .3f, M_PAINT, rgb(0x1c1f23, 90), 1 | 2 | 4 | 8 | 16, &PROBE, TF_OCC);
      m.sign(f, x, x + ww, y, y + hh, .305f, id, 4.0f, 6.5f);
    } else if (W > 4) for (int k = 0; k < 3; k++) { int id = signId("poster0") + r.i(4); F x = W * .2f + k * .95f; m.sign(f, x, x + .8f, 1.0f, 2.12f, .012f, id, 1, 0, false); }
  }
}
