// コース1「雨あかり市」: 大通り → 屋根のある商店街 → ちょうちんの横丁 → 高架を登る → 大通りの上を渡る
// → 工事中の切れ目を飛ぶ → 水びたしの旧市街 → 地下道 → ヘアピン → 大通り
#include "courses.h"

static const F U_ZONE[] = {0, 6.1f, 9.0f, 14.6f, 17.6f, 23.0f, 23.9f, 31.4f, 37.6f, 40.6f};
Zone zoneAt(const Track& t, F s) {
  static const Zone Z[] = {Z_MAIN, Z_ARCADE, Z_ALLEY, Z_CLIMB, Z_DECK, Z_JUMP, Z_FLOOD, Z_UNDER, Z_PIN};
  s = t.wrapS(s);
  for (int i = 8; i >= 0; i--)
    if (s >= t.u2s(U_ZONE[i])) return Z[i];
  return Z_MAIN;
}

void courseNeon(Track& t) {
  // x, z, 高さ, 道の半分の幅, 傾き(右へ下がるのが +)
  std::vector<CP> c = {
      {-106, 0, 0, 8, 0},          // 0 大通りの西のはし
      {-58, 0, 0, 8, 0},           // 1
      {0, 0, 0, 8, 0},             // 2
      {58, 0, 0, 8, 0},            // 3
      {112, -3, 0, 8, -2},         // 4 左へ
      {146, -20, 0, 8, -3},        // 5
      {160, -52, 0, 7, -1},        // 6
      {161, -86, 0, 6, 0},         // 7 商店街
      {161, -120, 0, 6, 0},        // 8
      {152, -150, 0, 6, -1},       // 9
      {124, -165, 0, 6, -1},       // 10 横丁
      {92, -156, 0, 5.6f, 0},      // 11
      {64, -138, 0, 5.6f, 0},      // 12
      {33, -138, 0, 5.6f, 0},      // 13
      {4, -155, 0, 5.8f, 0},       // 14
      {-28, -163, 0.5f, 6.6f, 0},  // 15 高架へ登る
      {-62, -159, 4.2f, 7, -1},    // 16
      {-93, -142, 8.0f, 7, -4},    // 17
      {-111, -110, 9.7f, 7, -5},   // 18
      {-109, -72, 10, 7, -2},      // 19
      {-95, -36, 10, 7, 1},        // 20
      {-87, 0, 10, 7, 0},          // 21 大通りの上
      {-86, 34, 10, 7, 0},         // 22
      {-85, 62, 10, 7, 0},         // 23 切れ目
      {-82, 104, 1.2f, 8, 0},      // 24 着地
      {-67, 136, 0, 8, -2},        // 25 水びたしの旧市街
      {-34, 153, 0, 7.4f, -1},     // 26
      {2, 152, 0, 7, 0},           // 27
      {36, 141, 0, 7, 0},          // 28
      {68, 128, 0, 7, 0},          // 29
      {95, 105, 0, 7.4f, -2},      // 30
      {101, 74, 0.45f, 7.4f, -3},   // 31 水を止める坂
      {84, 50, -1.7f, 7, -3},      // 32 地下道へ
      {52, 44, -4.9f, 7, 0},       // 33
      {14, 44, -6.3f, 7, 0},       // 34
      {-26, 44, -6.3f, 7, 0},      // 35
      {-64, 44, -4.9f, 7, 0},      // 36
      {-100, 43, -1.5f, 7.4f, 0},  // 37
      {-130, 39, 0, 8, 3},         // 38 ヘアピン(右)
      {-149, 21, 0, 8, 4},         // 39
      {-131, 2.5f, 0, 8, 3},       // 40
  };
  t.spline(c, true, 1.0f);
  t.laps = 3;
  const int W = FL_WALL_L | FL_WALL_R;
  t.spans({
      {0, 6.1f, W, SF_ROAD, 0.7f, 0.7f},
      {6.1f, 9.0f, W | FL_ROOF, SF_TILE, 0.9f, 0.9f},
      {9.0f, 14.6f, W, SF_STONE, 0.7f, 0.7f},
      {14.6f, 23.02f, W, SF_DECK, 0.5f, 0.5f},
      {15.2f, 23.02f, FL_BRIDGE, SF_DECK, 0.5f, 0.5f},
      {23.02f, 23.78f, FL_GAP | FL_BRIDGE, SF_ROAD, 20, 20},
      {23.78f, 31.4f, W | FL_FLOOD, SF_FLOOD, 1.2f, 1.2f},
      {31.4f, 33.06f, W, SF_ROAD, 0.6f, 0.6f},
      {33.06f, 35.94f, W | FL_TUNNEL | FL_ROOF, SF_TUNNEL, 0.6f, 0.6f},
      {35.94f, 41.0f, W, SF_ROAD, 0.7f, 0.7f},
  });
  // 着地の坂(24)は水の上に出ているので、水びたしは 24.5 から
  for (int i = 0; i < t.n; i++) {
    Smp& e = t.s[i];
    if ((e.fl & FL_FLOOD) && e.p.y > 0.12f) e.fl &= ~FL_FLOOD, e.surf = SF_ROAD;
  }
  t.racingLine();
  t.startS = t.u2s(1.86f);
  t.water = 0;
  t.offSurf = SF_WALK;
  t.terrainAlloc(-240, -250, 250, 240, 4.0f); // 街は平ら(高さは建物の側で作る)

  auto S = [&](F u) { return t.u2s(u); };
  t.ramps.push_back({S(23.02f) - 12, S(23.02f), -7.4f, 7.4f, 2.6f, 1});  // 工事の切れ目
  t.ramps.push_back({S(12.42f), S(12.42f) + 5, 0.4f, 5.2f, 1.0f, 0});    // 横丁の荷台
  t.ramps.push_back({S(27.4f), S(27.4f) + 6, -6.4f, -1.4f, 1.15f, 0});   // 水びたしの板の坂
  t.ramps.push_back({S(29.3f), S(29.3f) + 6, 1.4f, 6.4f, 1.15f, 0});
  t.ramps.push_back({S(3.62f), S(3.62f) + 6, -7.2f, -2.4f, 1.1f, 0});    // 大通りの工事の板
  auto pad = [&](F u, F d) { t.pads.push_back({S(u), d, 3.2f, 1.7f}); };
  pad(3.0f, 4.6f), pad(7.3f, 0), pad(10.4f, -3), pad(13.6f, 3), pad(16.2f, 0), pad(19.6f, -3.6f), pad(21.9f, 0), pad(26.4f, 3.4f), pad(30.6f, -3.6f), pad(33.2f, -3), pad(34.4f, 3), pad(35.6f, -3), pad(38.0f, -4.4f);
  auto row = [&](F u, int n, F w, F off = 0) {
    for (int i = 0; i < n; i++) t.boxes.push_back({S(u), off + (n > 1 ? mix(-w, w, (F)i / (n - 1)) : 0), 1.1f, {}, 0});
  };
  row(3.35f, 5, 5.6f), row(8.6f, 4, 4.0f), row(15.0f, 4, 4.6f), row(20.5f, 5, 5.2f), row(25.4f, 5, 5.6f), row(31.0f, 4, 4.8f), row(36.7f, 5, 5.0f);
  auto coins = [&](F a, F b, int n, F d0, F d1, F h = 0.85f) {
    for (int i = 0; i < n; i++) {
      F f = n > 1 ? (F)i / (n - 1) : 0;
      t.coins.push_back({mix(S(a), S(b), f), mix(d0, d1, f), h, {}, 0});
    }
  };
  coins(2.45f, 2.9f, 5, -4.5f, -4.5f), coins(4.5f, 5.5f, 5, -5.6f, -5.6f), coins(6.5f, 7.1f, 5, 3.6f, 3.6f), coins(9.4f, 10.2f, 5, -4, -4);
  coins(11.3f, 12.1f, 5, 3.6f, -3.0f), coins(17.2f, 18.6f, 6, -4.8f, -4.8f), coins(21.0f, 21.7f, 5, 0, 0);
  coins(25.7f, 26.2f, 4, -5, -5);
  coins(33.4f, 34.2f, 5, 3, -3), coins(34.7f, 35.4f, 5, -3, 3), coins(38.5f, 39.6f, 6, 5.4f, 5.4f), coins(0.1f, 0.6f, 5, 0, 0);
  for (const Ramp& r : t.ramps) // ジャンプ台の先: 飛んでいく線の上
    for (int i = 0, n = r.kind ? 6 : 4; i < n; i++) { F d = (r.d0 + r.d1) / 2, x = r.kind ? 9 + i * 9.f : 6 + i * 5.f; t.coins.push_back({t.wrapS(r.s1 + x), d, t.arcH(r, d, x, r.kind ? 29.f : 26.f, r.kind ? 9.1f : 7.6f), {}, 0}); }
}

bool buildCourse(Track& t, int id) {
  t = Track();
  if (id != 0) return false;
  courseNeon(t);
  for (Spot& b : t.boxes) b.p = t.pos(b.s, b.d, b.h);
  for (Spot& b : t.coins) b.p = t.pos(b.s, b.d, b.h);
  t.buildCells();
  return true;
}
