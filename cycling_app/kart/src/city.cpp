// 雨あかり市: 道・歩道・高架・地下道・商店街の屋根・水びたしの通りと、建物の並べ方
#include "city.h"
static const int OWN = TF_OWN | TF_OCC;
static const F WATER_Y = 0.10f;

// 道にそった縦の帯。sd 側の横 d の所に立ち、in なら道のほうを向く
struct Rib { V3 a, b; F u0, u1; };
static void ribbon(MB& m, const Track& t, int i0, int i1, int step, int sd, F d, F y0, F y1, Mat mt, RGBA c, bool in, F den, int fl, bool absY1 = false, bool absY0 = false, const LMap* LL = nullptr) {
  F W = (i1 - i0) * t.ds, H = 0;
  for (int i = i0; i <= i1; i += step) { const Smp& e = t.s[t.wrap(i)]; H = std::max(H, (absY1 ? y1 : e.p.y + y1) - (absY0 ? y0 : e.p.y + y0)); }
  if (H < .02f) return;
  LMap L = PROBE;
  if (LL) L = *LL; else if (den > 0) L = m.alloc(W, H, den), fl |= TF_OWN;
  for (int i = i0; i < i1; i += step) {
    int j = std::min(i + step, i1);
    const Smp &p = t.s[t.wrap(i)], &q = t.s[t.wrap(j)];
    V3 a = p.p + p.r * (sd * (p.hw + d)), b = q.p + q.r * (sd * (q.hw + d));
    F ay = a.y, by = b.y, a0 = absY0 ? y0 : ay + y0, a1 = absY1 ? y1 : ay + y1, b0 = absY0 ? y0 : by + y0, b1 = absY1 ? y1 : by + y1;
    if (a1 - a0 < .01f && b1 - b0 < .01f) continue;
    F ua = (i - i0) * t.ds, ub = (j - i0) * t.ds;
    V3 A0(a.x, a0, a.z), A1(a.x, std::max(a0, a1), a.z), B0(b.x, b0, b.z), B1(b.x, std::max(b0, b1), b.z);
    bool fwd = (sd < 0) == in; // 左の壁が道を向くとき、進む向きが右になる
    if (fwd) m.quad(A0, B0, B1, A1, mt, c, ua, 0, ub, H, L, ua, 0, ub, H, fl);
    else m.quad(B0, A0, A1, B1, mt, c, ub, 0, ua, H, L, ub, 0, ua, H, fl);
  }
}
// 道にそった平らな帯(横 d0〜d1、道の高さ + y)。up なら上向き
static void slab(MB& m, const Track& t, int i0, int i1, int step, int cols, F d0, F d1, bool rel, F y, Mat mt, RGBA c, F den, int fl, bool up = true, const LMap* LL = nullptr, bool absY = false) {
  F D0 = 1e9f, D1 = -1e9f;
  auto lat = [&](const Smp& e, F f) { // rel: 道の半分の幅からの差(d0 は左、d1 は右)
    if (rel) return mix(-e.hw - d0, e.hw + d1, f);
    F sg = d0 < 0 ? -1.f : 1.f;
    return sg > 0 ? e.hw + mix(d0, d1, f) : -e.hw + mix(d0, d1, f);
  };
  for (int i = i0; i <= i1; i += step) { const Smp& e = t.s[t.wrap(i)]; D0 = std::min(D0, lat(e, 0)), D1 = std::max(D1, lat(e, 1)); }
  LMap L = PROBE;
  if (LL) L = *LL; else if (den > 0) L = m.alloc(D1 - D0, (i1 - i0) * t.ds, den, D0, 0), fl |= TF_OWN;
  F base = std::fmod(t.wrapS(i0 * t.ds), 64.f);
  for (int i = i0; i < i1; i += step) {
    int j = std::min(i + step, i1);
    const Smp &p = t.s[t.wrap(i)], &q = t.s[t.wrap(j)];
    F va = (i - i0) * t.ds, vb = (j - i0) * t.ds;
    for (int k = 0; k < cols; k++) {
      F a0 = lat(p, (F)k / cols), a1 = lat(p, (k + 1.f) / cols), b0 = lat(q, (F)k / cols), b1 = lat(q, (k + 1.f) / cols);
      V3 A = p.p + p.r * a0, B = p.p + p.r * a1, C = q.p + q.r * b1, D = q.p + q.r * b0;
      if (absY) A.y = B.y = C.y = D.y = y; else A.y += y, B.y += y, C.y += y, D.y += y;
      uint32_t o = (uint32_t)m.v.size();
      if (up) m.quad(A, B, C, D, mt, c, a0, base + va, b1, base + vb, L, a0, va, a1, vb, fl);
      else m.quad(B, A, D, C, mt, c, a1, base + va, b0, base + vb, L, a1, va, a0, vb, fl);
      // 横の幅が変わる所でも、模様と光がずれないように直す
      auto fix = [&](int n, F dd, F vv) {
        Vtx& w = m.v[o + n];
        w.u = (int16_t)clampf(std::floor(dd * 256 + .5f), -32767, 32767);
        if (!L.probe()) w.lu = (uint16_t)clampf(std::floor((L.x + (dd - L.a0) * L.k) * 16 + .5f), 0, 65534);
        (void)vv;
      };
      if (up) fix(0, a0, va), fix(1, a1, va), fix(2, b1, vb), fix(3, b0, vb);
      else fix(0, a1, va), fix(1, a0, va), fix(2, b0, vb), fix(3, b1, vb);
    }
  }
}

void City::roads() {
  const int SEG = 40;
  for (int i = 0; i < t.n; i += SEG) {
    int e = std::min(i + SEG, t.n), a = i;
    // 切れ目(GAP)と路面の種類で区切る
    while (a < e) {
      const Smp& s = t.s[a];
      int b = a + 1;
      while (b < e && t.s[b].surf == s.surf && (t.s[b].fl & (FL_GAP | FL_TUNNEL)) == (s.fl & (FL_GAP | FL_TUNNEL))) b++;
      if (!(s.fl & FL_GAP)) {
        Zone z = zoneAt(t, a * t.ds);
        Mat mt = s.surf == SF_TILE ? M_FLOOR : s.surf == SF_STONE ? M_STONE : s.surf == SF_DECK ? M_DECK : M_ASPHALT;
        F ex = z == Z_ARCADE || z == Z_ALLEY ? 2.6f : z == Z_FLOOD ? 5 : .78f;
        int wet = s.surf == SF_TILE ? 90 : s.surf == SF_TUNNEL ? 70 : 255;
        slab(m, t, a, b, 2, 4, ex, ex, true, 0, mt, rgb(0xffffff, wet), 4, OWN);
      }
      a = b;
    }
  }
}
// 道の白い線・横断歩道・矢印・スタートの線
void City::marks() {
  auto strip = [&](F s0, F s1, F d0, F d1, int col, int wear) {
    int a = (int)std::floor(s0 / t.ds), b = (int)std::ceil(s1 / t.ds);
    F L = s1 - s0;
    for (int i = a; i < b; i += 2) {
      F u0 = std::max(s0, i * t.ds), u1 = std::min(s1, (i + 2) * t.ds);
      if (u1 <= u0 || t.rampH(u0, d0) > 0 || t.rampH(u1, d0) > 0) continue; // ジャンプ台の上には描かない
      V3 A = t.pos(u0, d0), B = t.pos(u0, d1), C = t.pos(u1, d1), D = t.pos(u1, d0);
      V3 up(0, .012f, 0);
      m.quad(A + up, B + up, C + up, D + up, M_MARK, rgb(col, wear), d0, u0 - s0, d1, u1 - s0, PROBE, 0, 0, 0, 0, 0);
    }
    (void)L;
  };
  for (F s = 0; s < t.len; s += 8) {
    const Smp& e = t.at(s);
    if (e.fl & FL_GAP) continue;
    Zone z = zoneAt(t, s);
    F w = e.hw;
    if (z == Z_MAIN || z == Z_PIN || z == Z_UNDER) {
      strip(s, s + 8, -w + .28f, -w + .42f, 0xe8e8e2, 170), strip(s, s + 8, w - .42f, w - .28f, 0xe8e8e2, 170);
      strip(s, s + 8, -.16f, -.05f, 0xe0b43c, 150), strip(s, s + 8, .05f, .16f, 0xe0b43c, 150);
      if (z == Z_MAIN) for (F d : {-w * .5f, w * .5f}) strip(s, s + 4.2f, d - .07f, d + .07f, 0xe8e8e2, 160);
    } else if (z == Z_CLIMB || z == Z_DECK) {
      strip(s, s + 8, -w + .3f, -w + .5f, 0xe8e8e2, 190), strip(s, s + 8, w - .5f, w - .3f, 0xe8e8e2, 190), strip(s, s + 4.6f, -.08f, .08f, 0xe8e8e2, 180);
    }
  }
  for (F s : {t.u2s(.35f), t.u2s(3.05f)}) // 横断歩道
    for (F d = -7.2f; d < 7.2f; d += .98f) strip(s, s + 3.6f, d, d + .48f, 0xf0f0ec, 140);
  // スタートの線(市松)と、並ぶ位置
  for (int j = 0; j < 3; j++)
    for (int i = 0; i < 32; i++) strip(t.startS - .9f + j * .6f, t.startS - .3f + j * .6f, -8 + i * .5f, -7.5f + i * .5f, (i + j) & 1 ? 0xf6f6f2 : 0x101012, 220);
  for (int i = 0; i < 8; i++) { F s = t.startS - 3.2f - i * 2.2f, d = i & 1 ? 2.2f : -2.2f; strip(s, s + .14f, d - 1.1f, d + 1.1f, 0xf0f0ec, 210), strip(s - 1.1f, s, d - 1.1f, d - .98f, 0xf0f0ec, 210), strip(s - 1.1f, s, d + .98f, d + 1.1f, 0xf0f0ec, 210); }
}
void City::walks() {
  const int SEG = 24;
  for (int i = 0; i < t.n; i += SEG) {
    Zone z = zoneAt(t, (i + SEG / 2) * t.ds);
    int e = std::min(i + SEG, t.n);
    if (z != Z_MAIN && z != Z_PIN) continue;
    slab(m, t, i, e, 2, 1, .95f, 6.4f, false, .15f, M_WALK, rgb(0xffffff, 230), 3.5f, OWN);
    slab(m, t, i, e, 2, 1, -6.4f, -.95f, false, .15f, M_WALK, rgb(0xffffff, 230), 3.5f, OWN);
    for (int sd : {-1, 1}) slab(m, t, i, e, 2, 1, sd > 0 ? 2.5f : -2.8f, sd > 0 ? 2.8f : -2.5f, false, .158f, M_WALK, rgb(0xf0c030, 231), 0, 0); // 点字ブロック
  }
}
// 道のふちの、光る板(大通り・ヘアピン)
void City::barriers() {
  const SignDef& B = SIGNS[signId("band")];
  auto lin = [](int c) { return std::pow(c / 255.f, 2.2f); };
  for (int i = 0; i + 8 <= t.n; i += 8) {
    Zone z = zoneAt(t, (i + 4) * t.ds);
    if (z != Z_MAIN && z != Z_PIN) continue;
    for (int sd : {-1, 1}) {
      F d = .75f;
      LMap L = m.alloc(8, 1.1f, 3);
      ribbon(m, t, i, i + 8, 2, sd, d, 0, .12f, M_PAINT, rgb(0x202226, 120), true, 0, OWN, false, false, &L);
      ribbon(m, t, i, i + 8, 2, sd, d, .12f, 1.0f, M_PAINT, rgb(0x15171a, 80), true, 0, OWN, false, false, &L);
      ribbon(m, t, i, i + 8, 2, sd, d + .2f, .0f, 1.0f, M_PAINT, rgb(0x2a2d32, 120), false, 2, TF_OCC);
      slab(m, t, i, i + 8, 2, 1, sd > 0 ? d : -d - .2f, sd > 0 ? d + .2f : -d, false, 1.0f, M_PAINT, rgb(0x2a2d32, 90), 0, TF_OCC);
      bool led = (i / 8) % 3 != 1;
      int col = sd < 0 ? 0x18d8ff : 0xff2f9a;
      for (int j = 0; j < 8; j += 2) {
        const Smp &p = t.s[t.wrap(i + j)], &q = t.s[t.wrap(i + j + 2)];
        V3 a = p.p + p.r * (sd * (p.hw + d - .012f)), b = q.p + q.r * (sd * (q.hw + d - .012f));
        if (sd > 0) std::swap(a, b);
        V3 e1 = b - a;
        F k0 = (F)(sd < 0 ? j : 6 - j) / 8, k1 = k0 + .25f;
        if (led) {
          F x0 = B.x + 1 + k0 * (B.w - 2), x1 = B.x + 1 + k1 * (B.w - 2);
          m.quad(a + V3(0, .16f, 0), b + V3(0, .16f, 0), b + V3(0, .88f, 0), a + V3(0, .88f, 0), M_SIGN, lumA(0xfffffe, 4.5f), x0, B.y + B.h - 1.f, x1, B.y + 1.f, PROBE, 0, 0, 0, 0, TF_OCC | TF_LIGHT);
          m.lights.push_back({a + V3(0, .16f, 0), e1, V3(0, .72f, 0), B.r * 14, B.g * 14, B.b * 14});
        }
        // 上のふちの光の線(左が水色、右がもも色)
        m.quad(a + V3(0, .93f, 0), b + V3(0, .93f, 0), b + V3(0, .985f, 0), a + V3(0, .985f, 0), M_EMIT, lumA(col, 13), 0, 0, 1, 1, PROBE, 0, 0, 0, 0, TF_OCC | TF_LIGHT);
        m.lights.push_back({a + V3(0, .93f, 0), e1, V3(0, .055f, 0), lin(col >> 16) * 26, lin(col >> 8 & 255) * 26, lin(col & 255) * 26});
      }
    }
  }
}
// 高架: 橋の横・裏・柱・照明
void City::deck() {
  const int SEG = 24;
  F d = .5f, T = .26f;
  for (int i = 0; i < t.n; i += SEG) {
    for (int k = i; k < std::min(i + SEG, t.n); k += 8) {
      int e = k + 8;
      const Smp& s = t.s[t.wrap(k + 4)];
      if (s.surf != SF_DECK || (t.s[t.wrap(e)].fl & FL_GAP)) continue;
      RGBA c = rgb(0xb4b5b0);
      F y = s.p.y;
      for (int sd : {-1, 1}) {
        ribbon(m, t, k, e, 2, sd, d, 0, .92f, M_CONC, c, true, 3, OWN);
        ribbon(m, t, k, e, 2, sd, d + T, y > 1.6f ? -1.35f : 0, .92f, M_PANEL, c, false, 1.5f, OWN, false, y <= 1.6f);
        slab(m, t, k, e, 2, 1, sd > 0 ? d : -d - T, sd > 0 ? d + T : -d, false, .92f, M_CONC, c, 1.5f, OWN);
        std::vector<V3> p, q;
        for (int j = k; j <= e; j += 2) { const Smp& a = t.s[t.wrap(j)]; V3 o = a.p + a.r * (sd * (a.hw + d + T / 2)); p.push_back(o + V3(0, 1.32f, 0)), q.push_back(o + V3(0, 1.12f, 0)); }
        m.tube(p, .035f, 6, M_METAL, rgb(0xa8adb0)), m.tube(q, .025f, 5, M_METAL, rgb(0xa8adb0));
        for (int j = k; j < e; j += 4) { const Smp& a = t.s[t.wrap(j)]; V3 o = a.p + a.r * (sd * (a.hw + d + T / 2)); m.cyl(o + V3(0, .9f, 0), o + V3(0, 1.34f, 0), .03f, .03f, 5, M_METAL, rgb(0x90959a), 0, false); }
        // 視線を導く光(反射板のかわりの小さな灯)
        for (int j = k; j < e; j += 8) {
          Fr f = side(j * t.ds, sd, t.s[t.wrap(j)].hw + d - .02f);
          m.emit(f, -.16f, .16f, .62f, .74f, .012f, sd < 0 ? 0x30e0ff : 0xff4aa8, 22, 14);
        }
        if (y > 1.6f && y < 5) ribbon(m, t, k, e, 2, sd, d + T - .3f, 0, -1.35f, M_CONC, rgb(0x9a9b96), false, 1, OWN, false, true); // 登り始めは壁で支える
      }
      if (y > 1.6f) slab(m, t, k, e, 2, 2, d + T, d + T, true, -1.35f, M_CONC, rgb(0x8f908c), 1.5f, OWN, false);
      if (y > 4) for (F q : {-4.6f, 0.f, 4.6f}) { // けた
        const Smp& a = t.s[t.wrap(k)]; const Smp& b = t.s[t.wrap(e)];
        for (int sd : {-1, 1}) { V3 A = a.p + a.r * (q + sd * .3f) + V3(0, -2.2f, 0), B = b.p + b.r * (q + sd * .3f) + V3(0, -2.2f, 0); LMap L = m.alloc(8, .85f, 1); if (sd < 0) std::swap(A, B); m.quad(B, A, A + V3(0, .85f, 0), B + V3(0, .85f, 0), M_PAINT, rgb(0x5e6f78, 170), 0, 0, 8, .85f, L, 0, 0, 8, .85f, OWN); }
        V3 A = a.p + a.r * (q - .3f) + V3(0, -2.2f, 0), B = a.p + a.r * (q + .3f) + V3(0, -2.2f, 0), C = b.p + b.r * (q + .3f) + V3(0, -2.2f, 0), D = b.p + b.r * (q - .3f) + V3(0, -2.2f, 0);
        LMap L = m.alloc(.6f, 8, 1);
        m.quad(B, A, D, C, M_PAINT, rgb(0x5e6f78, 170), .6f, 0, 0, 8, L, .6f, 0, 0, 8, OWN);
      }
    }
  }
  // 柱(下の道と重ならない所だけ)
  F last = -99;
  for (int i = 0; i < t.n; i++) {
    const Smp& e = t.s[i];
    if (e.surf != SF_DECK || e.p.y < 4 || (e.fl & FL_GAP) || i * t.ds - last < 22) continue;
    bool ok = true;
    for (int j = 0; j < t.n; j += 2) { const Smp& q = t.s[j]; if (q.p.y < 3 && (q.p.x - e.p.x) * (q.p.x - e.p.x) + (q.p.z - e.p.z) * (q.p.z - e.p.z) < (q.hw + 2.6f) * (q.hw + 2.6f)) ok = false; }
    if (!ok) continue;
    last = i * t.ds;
    Fr f = side(i * t.ds, 1, 0, 0);
    std::swap(f.u, f.w), f.w = cross(f.u, f.v); // u: 横 / w: 進む向き
    m.box(f, -1, 1, 0, e.p.y - 3.4f, -.9f, .9f, M_CONC, rgb(0xa6a7a2), 1 | 2 | 4 | 32, nullptr, TF_OCC, 2);
    m.box(f, -e.hw + .4f, e.hw - .4f, e.p.y - 3.4f, e.p.y - 2.2f, -1, 1, M_CONC, rgb(0xa6a7a2), 63, nullptr, TF_OCC, 1.5f);
    lots.push_back({V3(e.p.x, 0, e.p.z), f.u, 1.4f, 1.4f, 5});
  }
  // 高架の照明
  int k = 0;
  for (F s = t.u2s(15.2f); s < t.u2s(22.8f); s += 21, k++) { int sd = k & 1 ? 1 : -1; lamp(side(s, sd, t.at(s).hw + d + T / 2), 8.6f, 2.5f, 0xffc890, 900); }
  // 大通りの上の裏側の明かり
  for (F x : {-94.f, -87.f, -80.f}) { Fr f; f.o = {x, 8.62f - .02f, 0}; for (F z : {-5.f, 0.f, 5.f}) { Fr g = f.at(0, 0, z); m.emit(g.bottom(), -.7f, .7f, -.1f, .1f, .05f, 0xe8f6ff, 30, 40); } }
}
// 地下道: 掘り下げた壁・入口・中の白いタイルと蛍光灯
void City::tunnel() {
  const F CH = 4.5f;
  int a = (int)(t.u2s(31.45f) / t.ds), b = (int)(t.u2s(37.55f) / t.ds), ta = -1, tb = -1;
  for (int i = a; i < b; i++) if (t.s[i].fl & FL_TUNNEL) { if (ta < 0) ta = i; tb = i; }
  for (int i = a; i < b; i += 8) {
    int e = std::min(i + 8, b);
    bool tn = i >= ta && i <= tb;
    for (int sd : {-1, 1}) {
      if (!tn) {
        ribbon(m, t, i, e, 2, sd, .72f, 0, 1.0f, M_PANEL, rgb(0xb0b1ac), true, 3, OWN, true);
        ribbon(m, t, i, e, 2, sd, .72f + .25f, 0, 1.0f, M_CONC, rgb(0x9a9b96), false, 1.5f, OWN, true, true);
        slab(m, t, i, e, 2, 1, sd > 0 ? .72f : -.97f, sd > 0 ? .97f : -.72f, false, 1.0f, M_CONC, rgb(0xa6a7a2), 1.5f, OWN, true, nullptr, true);
      } else {
        LMap L = m.alloc(8, CH, 3);
        ribbon(m, t, i, e, 2, sd, .72f, 0, 3.3f, M_WTILE, rgb(0xf2f4f0, 60), true, 0, OWN, false, false, &L);
        LMap U = shiftL(L, 0, -3.3f); U.b0 = L.b0 - 3.3f;
        ribbon(m, t, i, e, 2, sd, .72f, 3.3f, CH, M_CONC, rgb(0xa2a39e), true, 0, OWN, false, false, &U);
        ribbon(m, t, i, e, 2, sd, .7f, 1.02f, 1.24f, M_PAINT, rgb(sd < 0 ? 0x1580c0 : 0xc02878, 60), true, 0, 0, false, false, &L);
      }
    }
    if (tn) {
      slab(m, t, i, e, 2, 2, .72f, .72f, true, CH, M_CONC, rgb(0xb6b7b2), 2, OWN, false);
      for (int k = i; k < e; k += 4)
        for (F q : {-3.4f, 3.4f}) {
          Fr f = side(k * t.ds + 1, 1, q);
          Fr g = f.at(0, CH - .08f, 0).bottom();
          m.box(f.at(0, CH, 0), -.95f, .95f, -.08f, 0, -.16f, .16f, M_PAINT, rgb(0xd0d2d0), 2 | 4 | 1 | 32, &PROBE, 0);
          m.emit(g, -.9f, .9f, -.12f, .12f, .002f, 0xf2fff6, 34, 26);
        }
    }
  }
  // 入口の壁と、上の表示
  for (int en = 0; en < 2; en++) {
    int i = en ? tb + 1 : ta;
    const Smp& e = t.s[t.wrap(i)];
    Fr f;
    V3 tt = norm(V3(e.t.x, 0, e.t.z));
    f.w = en ? tt : -tt, f.u = cross(f.v, f.w), f.o = {e.p.x, 0, e.p.z};
    F W = e.hw + 1, top = 1.6f, bot = e.p.y + CH;
    m.rect(f, -W, W, bot, top, 0, M_PANEL, rgb(0xa8a9a4), nullptr, OWN, 3);
    m.box(f, -W, W, top, top + .2f, -.4f, .1f, M_CONC, rgb(0xb0b1ac), 1 | 8 | 32, nullptr, TF_OCC, 2);
    int id = signId("led_arrow");
    F hh = top - bot - .3f, ww = hh * 960 / 540;
    for (int k = -1; k <= 1; k++) m.sign(f, k * (ww + .3f) - ww / 2, k * (ww + .3f) + ww / 2, bot + .15f, bot + .15f + hh, .06f, id, 4, 8);
  }
}
// 屋根のある商店街
void City::arcade() {
  F s0 = t.u2s(6.1f), s1 = t.u2s(9.0f);
  const F Y = 7.6f, RH = 2.4f;
  int a = (int)(s0 / t.ds), b = (int)(s1 / t.ds), n = (b - a) / 6;
  auto arch = [&](const Smp& e, F x, F lift) { F W = e.hw + 1.15f; return e.p + e.r * (x * W) + V3(0, Y + RH * std::sqrt(std::max(0.f, 1 - x * x)) + lift, 0); };
  const int Q = 10;
  for (int k = 0; k <= n; k++) {
    int i = a + k * 6;
    const Smp& e = t.s[t.wrap(i)];
    std::vector<V3> p, q;
    for (int j = 0; j <= Q * 2; j++) { F x = std::cos(PI - PI * j / (Q * 2)); p.push_back(arch(e, x, 0)), q.push_back(arch(e, x * .97f, -.16f)); }
    m.tube(p, .09f, 6, M_PAINT, rgb(0xdfe2e2, 110), TF_OCC);
    // 骨にそった光の管
    m.tube(q, .035f, 5, M_EMIT, lumA(k & 1 ? 0xffc98a : 0xffe2c0, 16));
    for (size_t j = 0; j + 4 < q.size(); j += 4) { V3 u = q[j + 4] - q[j], w = e.t * .12f; V3 c0 = q[j] - w * .5f - V3(0, .06f, 0); if (cross(u, w).y > 0) m.lights.push_back({c0, w, u, 1.0f * 15, .62f * 15, .30f * 15}); else m.lights.push_back({c0, u, w, 1.0f * 15, .62f * 15, .30f * 15}); }
    if (k == n) break;
    const Smp& g = t.s[t.wrap(i + 6)];
    LMap L = m.alloc(6, 20, 1.5f);
    for (int j = 0; j < Q; j++) {
      F x0 = std::cos(PI - PI * j / Q), x1 = std::cos(PI - PI * (j + 1) / Q), v0 = 20.f * j / Q, v1 = 20.f * (j + 1) / Q;
      m.quad(arch(e, x0, .1f), arch(g, x0, .1f), arch(g, x1, .1f), arch(e, x1, .1f), M_PAINT, rgb(0xe4e8ea, 120), 0, v0, 6, v1, L, 0, v0, 6, v1, OWN); // 裏(下)から見える
      m.quad(arch(g, x0, .16f), arch(e, x0, .16f), arch(e, x1, .16f), arch(g, x1, .16f), M_PAINT, rgb(0x9aa4aa, 80), 0, v0, 6, v1, PROBE, 0, 0, 0, 0, TF_OCC);
    }
    for (F x : {-.86f, -.4f, 0.f, .4f, .86f}) m.tube({arch(e, x, .02f), arch(g, x, .02f)}, .05f, 5, M_PAINT, rgb(0xdfe2e2, 110));
    // つり下げの明かりと、旗
    for (F q2 : {-2.6f, 2.6f}) {
      Fr f = side((i + 3) * t.ds, 1, q2);
      m.box(f.at(0, 6.9f, 0), -.9f, .9f, 0, .1f, -.13f, .13f, M_PAINT, rgb(0xd8dada), 1 | 2 | 4 | 8 | 32, &PROBE, 0);
      m.emit(f.at(0, 6.9f, 0).bottom(), -.85f, .85f, -.11f, .11f, .004f, 0xfff0dc, 30, 46);
      for (F u : {-.7f, .7f}) m.cyl(f.p(u, 7, 0), f.p(u, Y + 1.7f, 0), .008f, .008f, 4, M_PAINT, rgb(0x888888), 0, false);
    }
    if (k % 2 == 0) {
      Fr f = side((i + 3) * t.ds, -1, 0);
      std::swap(f.u, f.w), f.w = cross(f.u, f.v);
      int id = signId("poster0") + (k / 2) % 4;
      for (F x : {-3.9f, 3.9f}) { m.sign(f, x - .5f, x + .5f, 5.0f, 6.4f, .01f, id, 1, 0, false); m.sign(f.back(), -x - .5f, -x + .5f, 5.0f, 6.4f, .01f, id, 1, 0, false); m.cyl(f.p(x - .55f, 6.42f, 0), f.p(x + .55f, 6.42f, 0), .02f, .02f, 5, M_PAINT, rgb(0x777777), 0, false); }
    }
  }
  // 両はしの大きな看板
  for (int en = 0; en < 2; en++) {
    const Smp& e = t.s[t.wrap(en ? a + n * 6 : a)];
    Fr f;
    f.w = en ? e.t : -e.t, f.u = cross(f.v, f.w), f.o = e.p + f.w * .1f;
    F W = e.hw + 1.3f;
    int id = signId("arcade");
    for (int bk = 0; bk < 1; bk++) {
      F ww = W * 2 - .8f, hh = ww * SIGNS[id].h / SIGNS[id].w;
      m.box(f, -W, W, 5.7f, 5.95f + hh, 0, .35f, M_PAINT, rgb(0x2c4f7c, 90), 63, nullptr, TF_OCC, 2);
      m.sign(f, -ww / 2, ww / 2, 5.82f, 5.82f + hh, .36f, id, 4.4f, 8);
      m.sign(f.back(), -ww / 2, ww / 2, 5.82f, 5.82f + hh, .02f, id, 4.0f, 7);
    }
    for (int sd : {-1, 1}) m.box(f, sd * W - .22f, sd * W + .22f, 0, 5.8f, -.05f, .4f, M_GRANITE, rgb(0x7a7470), 1 | 2 | 4 | 32, nullptr, TF_OCC, 3);
    // 上の扇形の壁
    for (int j = 0; j < Q * 2; j++) {
      F x0 = std::cos(PI - PI * j / (Q * 2)), x1 = std::cos(PI - PI * (j + 1) / (Q * 2));
      V3 A = arch(e, x0, .1f), B = arch(e, x1, .1f), C(B.x, 7.6f, B.z), D(A.x, 7.6f, A.z);
      LMap L = m.alloc(1, 2, 2);
      if (en) m.quad(C, D, A, B, M_PAINT, rgb(0xd0d6da, 130), 0, 0, 1, 2, L, 0, 0, 1, 2, OWN); else m.quad(D, C, B, A, M_PAINT, rgb(0xd0d6da, 130), 0, 0, 1, 2, L, 0, 0, 1, 2, OWN);
    }
  }
}
// 水びたしの旧市街の水の面
void City::water() {
  F s0 = t.u2s(24.35f), s1 = t.u2s(31.15f);
  for (F z = 60; z < 206; z += 8)
    for (F x = -136; x < 158; x += 8) {
      V3 c(x + 4, 0, z + 4);
      F best = 1e9f;
      int bi = 0;
      for (int i = 0; i < t.n; i += 2) { if (t.s[i].p.y > 4) continue; F q = (t.s[i].p.x - c.x) * (t.s[i].p.x - c.x) + (t.s[i].p.z - c.z) * (t.s[i].p.z - c.z); if (q < best) best = q, bi = i; }
      F s = bi * t.ds;
      if (s < s0 - 6 || s > s1 + 12) continue;
      if (best > 62 * 62) continue;
      Fr f;
      f.o = {x, WATER_Y, z}, f.u = {1, 0, 0}, f.v = {0, 0, -1}, f.w = {0, 1, 0};
      m.rect(f, 0, 8, -8, 0, 0, M_WATER, rgb(0xffffff), nullptr, OWN, 1);
    }
}
// 建物を並べる
void City::rows() {
  auto place = [&](F s0, F s1, int sd, F d, F wmin, F wmax, F gap, auto make) {
    F s = s0;
    while (s < s1 - 3) {
      F w = r.r(wmin, wmax);
      bool ok = false;
      for (int tr = 0; tr < 5 && !ok; tr++, w *= .8f) {
        if (w < 3.6f) break;
        // 弦の長さが w になる終わりを探す
        F e = s + w;
        for (int k = 0; k < 6; k++) { F c = ::len(t.pos(e, sd * d) - t.pos(s, sd * d)); e += (w - c) * .9f; }
        if (e > s1 + 2) continue;
        // カーブの外側では、弦が道に近づくので、少し下げる
        F dd = d, mn = 1e9f;
        V3 a = t.pos(s, sd * d), b = t.pos(e, sd * d);
        for (int k = 1; k < 6; k++) { V3 q = mix(a, b, k / 6.f), c = t.pos(mix(s, e, k / 6.f), 0); q.y = c.y; mn = std::min(mn, ::len(q - c)); }
        if (mn < d) dd += (d - mn);
        Fr f = chord(s, e, sd, dd);
        F W = ::len(t.pos(e, sd * dd) - t.pos(s, sd * dd)), D = r.r(9, 13);
        W = std::min(W, w + 3);
        for (int k = 0; k < 4 && !ok; k++, D *= .72f) {
          Lot L{f.p(W / 2, 0, -D / 2), f.u, W / 2, D / 2, 20};
          if (D < 3.6f) break;
          if (clash(L, gap)) continue;
          lots.push_back(L), make(f, W, D, s), ok = true;
        }
        if (ok) s = e + (r.f() < .12f ? r.r(.6f, 1.6f) : .04f);
      }
      if (!ok) s += 2.5f;
    }
  };
  int shopM[] = {0, 1, 2, 3, 4, 5, 6, 7, 9, 11, 0, 1, 2, 8, 11, 3}, shopC[] = {1, 2, 2, 1, 9, 2, 7, 8, 6, 2, 1, 9}, shopS[] = {9, 6, 7, 11, 3, 1, 0, 6, 4, 11, 2, 9, 3};
  int km = 0, kc = 0, ks = 0;
  for (int sd : {-1, 1}) {
    // 大通りとヘアピン
    auto mk = [&](const Fr& f, F W, F D, F) {
      F q = r.f();
      int kind = shopM[(km += 5) % 16];
      if (W > 9.5f && q < .55f) bldgB(f, W, D, 4 + r.i(6));
      else if (W > 8 && q > .86f) bldgF(f, W, D, 4 + r.i(4));
      else bldgA(f, W, D, 3 + r.i(6), kind);
    };
    place(t.u2s(40.2f) - t.len, t.u2s(5.95f), sd, 14.1f, 5.6f, 15, .8f, mk);
    place(t.u2s(38.4f), t.u2s(40.2f) - 1, sd, 14.1f, 5.4f, 11, .8f, mk);
    // 商店街
    place(t.u2s(6.1f) + .5f, t.u2s(9.0f), sd, 7.15f, 4.6f, 7.5f, .7f, [&](const Fr& f, F W, F D, F) { bldgC(f, W, std::min(D, 9.f), 1 + r.i(2), shopS[(ks += 4) % 13]); });
    // 横丁
    place(t.u2s(9.05f), t.u2s(14.8f), sd, 6.75f, 3.9f, 6.4f, .55f, [&](const Fr& f, F W, F D, F) { if (r.f() < .22f) bldgA(f, W, D, 2 + r.i(3), shopC[(kc += 5) % 12]); else bldgC(f, W, D, 1 + r.i(2), shopC[(kc += 5) % 12]); });
    // 高架の両わき(高い建物が、道の目の高さに窓と看板を見せる)
    place(t.u2s(14.9f), t.u2s(22.6f), sd, 11.6f, 6, 13, 2.4f, [&](const Fr& f, F W, F D, F) { F q = r.f(); int n = 4 + r.i(6); if (q < .5f) bldgA(f, W, D, n, 8); else if (q < .8f) bldgB(f, W, D, n); else bldgF(f, W, D, n); });
    // 水びたしの旧市街
    place(t.u2s(24.1f), t.u2s(31.6f), sd, 10.1f, 4.4f, 7.6f, 1.6f, [&](const Fr& f, F W, F D, F) { if (r.f() < .2f) bldgA(f, W, D, 2 + r.i(3), shopC[(kc += 5) % 12]); else bldgC(f, W, D, 1 + r.i(2), shopC[(kc += 5) % 12]); });
    // 地下道の入口の両わき
    place(t.u2s(31.7f), t.u2s(33.3f), sd, 13, 5.5f, 9, 2, [&](const Fr& f, F W, F D, F) { bldgA(f, W, D, 3 + r.i(4), shopM[(km += 5) % 16]); });
    place(t.u2s(35.7f), t.u2s(38.3f), sd, 13, 5.5f, 9, 2, [&](const Fr& f, F W, F D, F) { bldgA(f, W, D, 3 + r.i(4), shopM[(km += 5) % 16]); });
  }
}
// うしろに見えるビルと、遠くの街なみ・地面
void City::fill() {
  Rng q(99);
  int c = 0;
  for (int k = 0; k < 2600 && c < 150; k++) {
    V3 p(q.r(-235, 245), 0, q.r(-245, 240));
    F W = q.r(12, 26), D = q.r(12, 24), H = q.r(16, 52), yaw = q.r(0, 1) < .8f ? 0 : q.r(-.6f, .6f);
    Lot L{p, {std::cos(yaw), 0, -std::sin(yaw)}, W / 2, D / 2, H};
    if (clash(L, 7)) continue;
    if (p.z > 62 && p.z < 175 && p.x > -90 && p.x < 100) H = std::min(H, 14.f); // 旧市街の中は低い
    lots.push_back(L), farBox(p, yaw, W, D, H, k), c++;
  }
  for (int k = 0; k < 190; k++) {
    F a = q.r(0, TAU), R = q.r(300, 760);
    V3 p(std::cos(a) * R * 1.05f, 0, std::sin(a) * R - 5);
    F H = q.r(35, 90) + (q.f() < .3f ? q.r(40, 130) : 0);
    farBox(p, q.r(-.5f, .5f), q.r(22, 46), q.r(20, 40), H, 5000 + k);
  }
  // 地面(道の近くは歩道があるので、あけておく)
  for (F z = -250; z < 246; z += 16)
    for (F x = -250; x < 256; x += 16) {
      bool cut = false;
      for (int i = 0; i < t.n && !cut; i += 3) { const Smp& e = t.s[i]; if (e.fl & FL_TUNNEL) continue; F dx = std::max(0.f, std::fabs(e.p.x - x - 8) - 8), dz = std::max(0.f, std::fabs(e.p.z - z - 8) - 8); if (e.p.y < .6f && dx * dx + dz * dz < (e.hw + 1) * (e.hw + 1)) cut = true; }
      Fr f;
      f.o = {x, -.06f, z}, f.u = {1, 0, 0}, f.v = {0, 0, -1}, f.w = {0, 1, 0};
      if (!cut) { m.rect(f, 0, 16, -16, 0, 0, M_ASPHALT, rgb(0xb0b0b0, 200), nullptr, OWN, .5f); continue; }
      for (int j = 0; j < 8; j++)
        for (int k = 0; k < 8; k++) {
          F X = x + k * 2, Z = z + j * 2;
          bool c2 = false;
          for (int i = 0; i < t.n && !c2; i++) { const Smp& e = t.s[i]; if ((e.fl & FL_TUNNEL) || e.p.y > .6f) continue; F dx = e.p.x - X - 1, dz = e.p.z - Z - 1, D = std::sqrt(dx * dx + dz * dz); if (D < e.hw + (e.p.y < -.2f ? 2.2f : 1.0f)) c2 = true; }
          if (!c2) m.rect(f, X - x, X - x + 2, -(Z - z) - 2, -(Z - z), 0, M_ASPHALT, rgb(0xb0b0b0, 200), nullptr, OWN, .6f);
        }
    }
}
void City::props() {
  // 大通りの街灯・自動販売機・見物の人の場所
  int k = 0;
  for (F s = 6; s < t.u2s(5.9f); s += 22, k++)
    for (int sd : {-1, 1}) {
      F S = s + (sd > 0 ? 11 : 0);
      const Smp& e = t.at(S);
      if (std::fabs(S - t.u2s(0.35f)) < 6) continue;
      lamp(side(S, sd, e.hw + 1.35f, .15f), 7.4f, 1.7f, 0xf4f0e6, 260);
    }
  for (F s = t.u2s(38.3f); s < t.len - 6; s += 20) for (int sd : {-1, 1}) lamp(side(s + (sd > 0 ? 10 : 0), sd, t.at(s).hw + 1.35f, .15f), 7.4f, 1.7f, 0xffd8a8, 300);
  const char* V[] = {"vend_red", "vend_blue", "vend_white"};
  for (F s = 14; s < t.len; s += r.r(26, 46)) {
    Zone z = zoneAt(t, s);
    if (z != Z_MAIN && z != Z_PIN) continue;
    int sd = r.i(2) ? 1 : -1;
    Fr f = side(s, sd, t.at(s).hw + 5.95f, .15f);
    int c = 1 + r.i(3);
    for (int i = 0; i < c; i++) vending(f, i * 1.12f, signId(V[r.i(3)]));
  }
  // 見物の人(大通り・ヘアピンの、光る板のうしろ)
  for (F s = 2; s < t.len; s += .62f) {
    Zone z = zoneAt(t, s);
    if (z != Z_MAIN && z != Z_PIN) continue;
    for (int sd : {-1, 1}) {
      F dn = .5f + .5f * noise2(s * .045f + sd * 13.7f, 3.3f), near = std::fabs(t.diff(t.startS, s));
      dn = std::max(dn, 1 - near / 55);
      if (r.f() > dn * .8f) continue;
      F d = t.at(s).hw + 1.5f + r.f() * r.f() * 2.6f;
      V3 p = t.pos(s, sd * d);
      p.y = .15f;
      bool hit = false;
      for (size_t i = crowd.size() > 60 ? crowd.size() - 60 : 0; i < crowd.size(); i++) if (len2(crowd[i] - p) < .34f) hit = true;
      if (hit) continue;
      V3 w = t.at(s).r * (F)-sd;
      crowd.push_back(p), crowdYaw.push_back(std::atan2(w.x, w.z) + r.r(-.5f, .5f));
    }
  }
  // 横丁: 道の上に、ちょうちんの列と電線
  k = 0;
  for (F s = t.u2s(9.35f); s < t.u2s(14.4f); s += 5.2f, k++) {
    const Smp& e = t.at(s);
    V3 a = t.pos(s, -e.hw - .8f, 4.7f), b = t.pos(s + 1.5f, e.hw + .8f, 4.7f);
    std::vector<V3> p;
    for (int i = 0; i <= 12; i++) { V3 q = mix(a, b, i / 12.f); q.y -= .75f * (1 - (i / 6.f - 1) * (i / 6.f - 1)); p.push_back(q); }
    m.tube(p, .012f, 4, M_CABLE, rgb(0x101010));
    static const char* LN[] = {"lan_red", "lan_white", "lan_red", "lan_org"};
    for (int i = 1; i < 12; i += 2) lantern(p[i] - V3(0, .36f, 0), signId(LN[k % 4]), std::atan2(-e.t.x, -e.t.z) + PI / 2, .82f);
  }
  // 電柱と電線(横丁のうしろ・旧市街)
  auto poles = [&](F s0, F s1, int sd, F off) {
    std::vector<V3> prev;
    for (F s = s0; s < s1; s += 21) {
      V3 p = t.pos(s, sd * (t.at(s).hw + off));
      p.y = 0;
      m.cyl(p, p + V3(0, 9.2f, 0), .17f, .12f, 8, M_CONC, rgb(0x9a9a94), TF_OCC);
      Fr f = side(s, sd, t.at(s).hw + off, 0);
      std::vector<V3> w;
      for (F y : {8.7f, 7.9f}) { m.box(f, -.05f, .05f, y, y + .09f, -.9f, .9f, M_METAL, rgb(0x70757a), 63, &PROBE, 0); for (F q : {-.8f, 0.f, .8f}) w.push_back(f.p(0, y + .2f, q)); }
      m.cyl(f.p(.35f, 6.6f, 0), f.p(.35f, 7.5f, 0), .24f, .24f, 10, M_PAINT, rgb(0x8a8f92), 0);
      w.push_back(f.p(0, 6.4f, .1f)), w.push_back(f.p(0, 6.1f, -.1f));
      if (!prev.empty()) for (size_t i = 0; i < w.size(); i++) { std::vector<V3> c; for (int j = 0; j <= 8; j++) { V3 q = mix(prev[i], w[i], j / 8.f); q.y -= (.5f + .1f * (i % 3)) * (1 - (j / 4.f - 1) * (j / 4.f - 1)); c.push_back(q); } m.tube(c, i > 5 ? .022f : .012f, 4, M_CABLE, rgb(0x0c0c0d)); }
      prev = w;
      lamp(side(s + .2f, sd, t.at(s).hw + off - .2f, 0).at(0, 0, 0), 5.4f, 1.3f, 0xffcf96, 260);
    }
  };
  poles(t.u2s(24.7f), t.u2s(31.0f), 1, 1.75f);
  poles(t.u2s(25.0f), t.u2s(30.8f), -1, 1.75f);
  // 水びたしの通りの、ふちの柵(水から出たくいと、光るロープ)
  for (int sd : {-1, 1}) {
    std::vector<V3> p, q;
    int col = sd < 0 ? 0x18d8ff : 0xff2f9a;
    for (F s = t.u2s(24.4f); s < t.u2s(31.2f); s += 2.6f) {
      V3 a = t.pos(s, sd * (t.at(s).hw + 1.25f));
      m.cyl(V3(a.x, a.y - .2f, a.z), V3(a.x, a.y + 1.02f, a.z), .06f, .055f, 7, M_WOOD, rgb(0x6a4e38), 0);
      p.push_back(a + V3(0, .92f, 0)), q.push_back(a + V3(0, .5f, 0));
    }
    m.tube(p, .022f, 6, M_EMIT, lumA(col, 15)), m.tube(q, .014f, 5, M_CABLE, rgb(0xa09070));
    auto lin = [](int c) { return std::pow(c / 255.f, 2.2f) * 34; };
    for (size_t i = 0; i + 1 < p.size(); i++) { V3 e = p[i + 1] - p[i]; V3 a = p[i]; if (sd > 0) a = p[i + 1], e = -e; m.lights.push_back({a, e, V3(0, .045f, 0), lin(col >> 16), lin(col >> 8 & 255), lin(col & 255)}); }
  }
  // 横丁の足もとの光の線(道のふちが分かるように)
  for (int sd : {-1, 1}) {
    int col = sd < 0 ? 0xffb050 : 0xff6a30;
    for (F s = t.u2s(9.0f); s < t.u2s(14.8f); s += 4) { std::vector<V3> p; for (int j = 0; j <= 4; j++) p.push_back(t.pos(s + j * .98f, sd * (t.at(s + j).hw + .66f), .06f)); m.tube(p, .02f, 5, M_EMIT, lumA(col, 9)); }
  }
}
// スタートの門
void City::gantry() {
  const Smp& e = t.at(t.startS);
  Fr f;
  f.w = norm(V3(-e.t.x, 0, -e.t.z)), f.u = cross(f.v, f.w), f.o = {e.p.x, 0, e.p.z}; // 走ってくる人のほうを向く
  F W = e.hw + 1.6f, Y = 6.1f, H = 2.6f;
  RGBA c = rgb(0xb8bdc2, 80);
  for (int s : {-1, 1}) {
    for (F a : {-.35f, .35f}) for (F b : {-.35f, .35f}) m.cyl(f.p(s * W + a, .15f, b), f.p(s * W + a, Y + H, b), .045f, .045f, 6, M_METAL, c, 0, false);
    for (int k = 0; k < 9; k++) { F y0 = .2f + k * .95f, y1 = y0 + .95f; for (F b : {-.35f, .35f}) m.cyl(f.p(s * W - .35f, k & 1 ? y0 : y1, b), f.p(s * W + .35f, k & 1 ? y1 : y0, b), .022f, .022f, 5, M_METAL, c, 0, false); for (F a : {-.35f, .35f}) m.cyl(f.p(s * W + a, k & 1 ? y0 : y1, -.35f), f.p(s * W + a, k & 1 ? y1 : y0, .35f), .022f, .022f, 5, M_METAL, c, 0, false); }
    m.box(f, s * W - .7f, s * W + .7f, .15f, .5f, -.7f, .7f, M_CONC, rgb(0x9c9d98), 63, nullptr, TF_OCC, 2);
  }
  m.box(f, -W - .3f, W + .3f, Y, Y + H, -.45f, .45f, M_PAINT, rgb(0x17191d, 70), 63, nullptr, TF_OCC, 1.5f);
  m.sign(f, -5.0f, 5.0f, Y + .12f, Y + .12f + 10 * 260 / 1100.f, .46f, signId("n_ame"), 4.6f, 10);
  m.sign(f.back(), -5.0f, 5.0f, Y + .12f, Y + .12f + 10 * 260 / 1100.f, .46f, signId("n_ame"), 4.6f, 10);
  for (int s : {-1, 1}) { m.sign(f, s * 7.0f - 1.7f, s * 7.0f + 1.7f, Y + .35f, Y + .35f + 3.4f * 540 / 960, .46f, signId("led_race"), 4, 9); m.sign(f.back(), s * 7.0f - 1.7f, s * 7.0f + 1.7f, Y + .35f, Y + .35f + 3.4f * 540 / 960, .46f, signId("led_wave"), 4, 9); }
  for (int i = 0; i < 9; i++) { F x = -8 + i * 2; m.emit(f.at(0, Y, 0).bottom(), x - .22f, x + .22f, -.2f, .2f, .02f, 0xffffff, 40, 60); }
}
void City::landmarks() {
  // 大通りの正面に見える電波塔
  V3 o(318, 0, -22);
  const F H = 168;
  auto rad = [&](F y) { F q = y / H; return 17 * std::pow(1 - q, 1.7f) + 1.1f; };
  for (int k = 0; k < 24; k++) {
    F y0 = H * k / 24, y1 = H * (k + 1) / 24, r0 = rad(y0), r1 = rad(y1);
    int col = (k / 3) & 1 ? 0xf4e8dc : 0xff5a26;
    V3 A[4], B[4];
    for (int i = 0; i < 4; i++) { F a = PI / 4 + i * PI / 2; A[i] = o + V3(std::cos(a) * r0, y0, std::sin(a) * r0), B[i] = o + V3(std::cos(a) * r1, y1, std::sin(a) * r1); }
    for (int i = 0; i < 4; i++) { int j = (i + 1) & 3; m.cyl(A[i], B[i], .5f, .45f, 4, M_EMIT, lumA(col, 1.7f), 0, false); m.cyl(A[i], B[j], .2f, .2f, 3, M_EMIT, lumA(col, 1.1f), 0, false); m.cyl(A[j], B[i], .2f, .2f, 3, M_EMIT, lumA(col, 1.1f), 0, false); m.cyl(B[i], B[j], .24f, .24f, 3, M_EMIT, lumA(col, 1.3f), 0, false); }
  }
  for (F y : {70.f, 118.f}) { F q = rad(y) + 2.4f; m.cyl(o + V3(0, y - 2.4f, 0), o + V3(0, y + 2.4f, 0), q, q, 16, M_EMIT, lumA(0xffe6b0, 5), 0); }
  m.cyl(o + V3(0, H, 0), o + V3(0, H + 24, 0), .7f, .2f, 5, M_EMIT, lumA(0xffffff, 3), 0);
  // 旧市街のむこうの大きな観覧車
  V3 c(-34, 52, 318);
  const F R = 44;
  int N = 36;
  for (int i = 0; i < N; i++) {
    F a = TAU * i / N, b = TAU * (i + 1) / N;
    V3 p(std::cos(a), std::sin(a), 0), q(std::cos(b), std::sin(b), 0);
    int col = (const int[]){0xff3a8c, 0x8a4aff, 0x2ab4ff, 0x38ffc0, 0xffe24a, 0xff8a3a}[i * 6 / N];
    for (F z : {-1.6f, 1.6f}) { V3 d(0, 0, z); m.cyl(c + p * R + d, c + q * R + d, .32f, .32f, 4, M_EMIT, lumA(col, 6), 0, false), m.cyl(c + p * 3 + d, c + p * R + d, .13f, .13f, 3, M_EMIT, lumA(col, 4), 0, false); }
    if (i % 2 == 0) m.cyl(c + p * (R + 1.2f) + V3(0, -1.5f, 0), c + p * (R + 1.2f) + V3(0, 1.0f, 0), 1.3f, 1.3f, 8, M_EMIT, lumA(0xfff0d0, 2), 0);
  }
  for (int s : {-1, 1}) for (F z : {-3.f, 3.f}) m.cyl(c + V3(0, 0, z), V3(c.x + s * 24, 0, c.z + z * 2), .7f, .9f, 6, M_PAINT, rgb(0xb0b4b8), 0, false);
}
void City::build() {
  roads(), marks(), walks(), barriers(), deck(), tunnel(), arcade(), gantry(), event();
  water(), rows(), wallDeco(), props(), fill(), landmarks();
}
