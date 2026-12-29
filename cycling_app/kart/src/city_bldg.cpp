// 建物: 雑居ビル / 事務所 / 古い店 / 集合住宅 / 遠くのビル
#include "city.h"
static const int OWN = TF_OWN | TF_OCC;
static const char* VS[] = {"kissa", "akari", "yorimichi", "tori", "hibiki", "tonpu", "shichi", "hogushi", "manabi", "shika", "ramen", "raifuku", "mokuren", "yorunoneko", "wadachi", "mayu", "nami", "honoo", "hoshi", "hari", "tsugihagi", "kohi", "yuge", "mirage", "tamago", "tokei", "n_bar", "n_pixel", "n_darts", "n_oden", "n_jazz"};
static const char* HS[] = {"yamori", "itteki", "yorimichi_h", "aoba", "pixel_h", "diamond", "maruru", "ugetsu", "shirotae", "fuku", "minamo", "amane", "tamagoya", "honoo_h", "hallelujah", "cosmo", "kujira", "kumonoyu"};
// 店の種類 → 似合う横の看板
static int hsFor(int kind, Rng& r) {
  auto pick = [&](std::initializer_list<const char*> l) { return signId(l.begin()[r.i((int)l.size())]); };
  switch (kind) {
    case 0: return pick({"yamori", "yamori", "kujira"});
    case 1: return pick({"itteki", "tamagoya", "itteki"});
    case 2: return pick({"yorimichi_h", "hallelujah", "honoo_h"});
    case 3: return signId("aoba");
    case 4: return signId("pixel_h");
    case 5: return signId("diamond");
    case 6: return pick({"amane", "shirotae"});
    case 7: return signId("ugetsu");
    case 9: return pick({"maruru", "fuku"});
    case 11: return pick({"minamo", "cosmo", "amane"});
    default: return signId(HS[r.i(18)]);
  }
}

void City::sides(const Fr& f, F W, F D, F H, Mat w, RGBA c) {
  // 横の壁(となりより高い所だけ見える)。光の地図は粗くてよい
  m.rect(f.right(), 0, D, 0, H, W, w, c, nullptr, OWN, .8f);
  m.rect(f.left(), -D, 0, 0, H, 0, w, c, nullptr, OWN, .8f);
  m.rect(f.back(), -W, 0, 0, H, D, w, c, nullptr, TF_OCC, .5f);
  Fr a = f.right(), b = f.left(), k = f.back();
  a.o = f.p(W, 0, 0), b.o = f.p(0, 0, -D), k.o = f.p(W, 0, -D);
  walls.push_back({a, D, H}), walls.push_back({b, D, H}), walls.push_back({k, W, H});
}
void City::roofTop(const Fr& f, F W, F D, F H, int kind) {
  m.rect(f.top(), 0, W, 0, D, H, M_CONC, rgb(0x8b8c8a), nullptr, OWN, .6f);
  RGBA c = rgb(0x9a9b98);
  Fr g = f.at(0, H, 0);
  m.box(g, 0, W, 0, .9f, -.18f, 0, M_CONC, c, 1 | 8 | 32, nullptr, TF_OCC, 1);
  m.box(g, 0, .18f, 0, .9f, -D, -.18f, M_CONC, c, 2 | 4 | 8, nullptr, TF_OCC, .7f), m.box(g, W - .18f, W, 0, .9f, -D, -.18f, M_CONC, c, 2 | 4 | 8, nullptr, TF_OCC, .7f);
  if (kind & 1) { // 水のタンク
    F x = r.r(1.4f, std::max(1.5f, W - 1.6f)), z = -r.r(D * .4f, D * .8f);
    for (int i = 0; i < 4; i++) { F a = i * PI / 2 + .78f; m.cyl(g.p(x + std::cos(a) * .8f, 0, z + std::sin(a) * .8f), g.p(x + std::cos(a) * .8f, 1.2f, z + std::sin(a) * .8f), .05f, .05f, 5, M_PAINT, rgb(0x6a6e72), 0, false); }
    m.cyl(g.p(x, 1.2f, z), g.p(x, 2.9f, z), 1.05f, 1.0f, 14, M_PAINT, rgb(0xb8b49c, 170), TF_OCC);
  }
  if (kind & 2) { // 階段の小屋とアンテナ
    F x = r.r(.6f, std::max(.7f, W - 3.4f));
    m.box(g, x, x + 2.8f, 0, 2.6f, -D + .8f, -D + 4.2f, M_PLASTER, rgb(0x9c9a94), 1 | 2 | 4 | 8, nullptr, TF_OCC, .7f);
    V3 p = g.p(x + 1, 2.6f, -D + 2);
    m.cyl(p, p + V3(0, 4, 0), .03f, .02f, 5, M_PAINT, rgb(0x777a7e), 0, false);
    for (int i = 0; i < 5; i++) { V3 q = p + V3(0, 3.0f + i * .22f, 0); m.cyl(q - f.u * (.6f - i * .08f), q + f.u * (.6f - i * .08f), .012f, .012f, 4, M_PAINT, rgb(0x9a9da0), 0, false); }
  }
  if (kind & 4) { // 屋上の大きな看板
    static const char* B[] = {"led_gel", "led_race", "led_wave", "led_weather", "n_lucky", "n_ame"};
    int id = signId(B[r.i(6)]);
    F ww = std::min(W - .4f, SIGNS[id].h > 400 ? 8.5f : 9.5f), hh = ww * SIGNS[id].h / SIGNS[id].w, x = (W - ww) / 2;
    for (F u = x + .3f; u < x + ww; u += 1.9f) m.box(g, u - .06f, u + .06f, 0, hh + 1.4f, -1.0f, -.88f, M_METAL, rgb(0x62676c), 7, &PROBE, 0);
    m.box(g, x - .1f, x + ww + .1f, 1.2f, 1.4f + hh, -.88f, -.62f, M_PAINT, rgb(0x2c2f33), 2 | 4 | 8 | 16 | 32, &PROBE, TF_OCC);
    m.sign(g, x, x + ww, 1.3f, 1.3f + hh, -.615f, id, 3.6f, 5.0f);
  }
}

// 雑居ビル: 細長く、階ごとに店。よこに袖看板が並ぶ
void City::bldgA(const Fr& f, F W, F D, int n, int kind) {
  static const struct { Mat w; int c; } WL[] = {{M_TILE, 0xb9ad98}, {M_TILE, 0x8d7f74}, {M_TILE, 0xd2cec4}, {M_BRICK, 0x9a5a44}, {M_PANEL, 0x9ea0a0}, {M_PLASTER, 0xb6b0a2}, {M_PANEL, 0x6d7276}, {M_TILE, 0x57606a}, {M_PLASTER, 0x8f8a80}, {M_CONC, 0xa3a29c}};
  auto& w = WL[r.i(10)];
  const F gh = 3.9f, fh = r.r(3.0f, 3.35f), H = gh + n * fh;
  LMap L = m.alloc(W, H, 3);
  RGBA wt = rgb(w.c), fr = rgb((const int[]){0x24262a, 0x8f9498, 0x4a3a2c, 0xc4c7c9}[r.i(4)], 90);
  // 1階
  F op = 2.75f;
  m.rect(f, 0, W, op, gh, 0, w.w, wt, &L, OWN);
  shop(f, L, W, op, std::min(D - .5f, r.r(3.4f, 5.4f)), kind);
  if (kind != 8 || r.f() < .5f) hsign(f, L, .2f, W - .2f, op + .02f, hsFor(kind, r), .24f, 1);
  if (r.f() < .45f && kind != 8) { // ひさし
    int col[] = {0x9c1f1c, 0x1c4d38, 0x203a6a, 0xb8892a, 0x5a2a1a};
    RGBA q = rgb(col[r.i(5)], 220);
    LMap P = m.alloc(W, 1.2f, 2);
    m.quad(f.p(.1f, op - .35f, 1.15f), f.p(W - .1f, op - .35f, 1.15f), f.p(W - .1f, op + .02f, .05f), f.p(.1f, op + .02f, .05f), M_PAINT, q, 0, 0, W, 1.2f, P, 0, 0, W, 1.2f, OWN);
    m.quad(f.p(W - .1f, op - .36f, 1.15f), f.p(.1f, op - .36f, 1.15f), f.p(.1f, op, .05f), f.p(W - .1f, op, .05f), M_PAINT, q, 0, 0, W, 1.2f, PROBE, 0, 0, W, 1.2f, 0);
    m.box(f, .1f, W - .1f, op - .55f, op - .35f, 1.13f, 1.15f, M_PAINT, q, 1 | 32, &PROBE, 0);
  }
  // 上の階
  bool bandW = r.f() < .55f;
  F edge = r.r(.45f, .8f), sill = r.r(.75f, 1.0f), head = r.r(2.25f, 2.55f);
  int mull = std::max(2, (int)((W - 2 * edge) / r.r(.9f, 1.4f)));
  for (int k = 0; k < n; k++) {
    F vb = gh + k * fh;
    std::vector<std::pair<F, F>> win;
    if (bandW) win.push_back({edge, W - edge});
    else { int c = std::max(1, (int)((W - .6f) / 2.4f)); for (int i = 0; i < c; i++) { F x = mix(edge, W - edge, (F)i / c), x1 = mix(edge, W - edge, (i + 1.f) / c); win.push_back({x + .22f, x1 - .22f}); } }
    floorWall(f, L, W, vb, fh, sill, head, win, w.w, wt);
    F p = k < 2 ? .8f : .42f;
    bool lit = r.f() < p;
    int hex = (const int[]){0xffd29a, 0xffe9cf, 0xe8f1ff, 0xffb870, 0xff8fc0, 0xb8d4ff}[r.i(k < 3 ? 6 : 4)];
    F lum = lit ? r.r(1.6f, 4.8f) : 0;
    for (auto& q : win) window(f, L, q.first, q.second, vb, sill, head, bandW ? mull : 2, fr, hex, bandW || r.f() < .75f ? lum : 0);
    if (r.f() < .5f) ac(f, L, r.r(.1f, std::max(.2f, W - 1)), vb + .05f, .05f);
  }
  // 袖看板の列(両はしのどちらか、または両方)
  int s0 = r.i(3);
  for (int sd = 0; sd < 2; sd++) {
    if ((s0 == 0 && sd) || (s0 == 1 && !sd)) continue;
    F u = sd ? W - .3f : .3f, v = gh + .75f + r.r(0, .8f);
    while (v + 4.0f < H + .4f && v < 27) {
      if (r.f() < .86f) { int id = signId(VS[r.i(31)]); vsign(f, L, u, v, id, .16f, 1), v += SIGNS[id].wm * SIGNS[id].h / SIGNS[id].w + .12f; }
      else v += fh;
    }
  }
  pipe(f, L, r.i(2) ? .14f : W - .14f, 0, H, rgb(0x8e8f8c));
  sides(f, W, D, H, w.w, wt);
  roofTop(f, W, D, H, 1 + (r.f() < .5f ? 2 : 0) + (W > 7 && r.f() < .3f ? 4 : 0));
}

// 事務所のビル: 縦の線の入ったガラスの壁
void City::bldgB(const Fr& f, F W, F D, int n) {
  const F gh = 4.6f, fh = 3.7f, H = gh + n * fh;
  LMap L = m.alloc(W, H, 2.5f);
  int base[] = {0x3a4148, 0x767c80, 0x5a4a3c, 0xa9adb0};
  RGBA wt = rgb(base[r.i(4)], 100), fr = rgb(r.i(2) ? 0x1e2124 : 0x9aa0a4, 70);
  m.rect(f, 0, W, 3.2f, gh, 0, M_GRANITE, wt, &L, OWN);
  shop(f, L, W, 3.2f, 5.5f, r.f() < .35f ? 10 : r.i(2) ? 0 : 11);
  if (r.f() < .7f) hsign(f, L, W * .2f, W * .8f, 3.25f, signId(HS[r.i(18)]), .16f, 1);
  int cols = std::max(3, (int)(W / 1.5f));
  for (int k = 0; k < n; k++) {
    F vb = gh + k * fh;
    floorWall(f, L, W, vb, fh, .55f, 3.05f, {{.3f, W - .3f}}, M_PANEL, wt, false);
    // 部屋ごとに、ついている・消えている
    int rooms = std::max(1, (int)(W / 5));
    for (int i = 0; i < rooms; i++) {
      F a = mix(.3f, W - .3f, (F)i / rooms), b = mix(.3f, W - .3f, (i + 1.f) / rooms);
      window(f, L, a, b, vb, .55f, 3.05f, std::max(1, cols / rooms), fr, r.i(4) ? 0xe9f2ff : 0xffe2b8, r.f() < .38f ? r.r(1.4f, 3.6f) : 0);
    }
  }
  for (int i = 0; i <= cols; i++) { F x = mix(.15f, W - .15f, (F)i / cols); m.box(f, x - .06f, x + .06f, gh, H, 0, .22f, M_METAL, wt, 7, &L, 0); }
  if (r.f() < .55f) { F v = gh + 1; int id = signId(VS[r.i(26)]); vsign(f, L, r.i(2) ? .3f : W - .3f, v, id, .26f, 1); }
  if (W > 10 && r.f() < .5f) { // 大きな画面
    int id = signId((const char*[]){"led_race", "led_gel", "led_wave", "led_weather"}[r.i(4)]);
    F ww = std::min(W - 2, 9.f), hh = ww * 540 / 960, x = (W - ww) / 2, v = gh + fh * (n > 4 ? 1.6f : .6f);
    m.box(f, x - .2f, x + ww + .2f, v - .2f, v + hh + .2f, 0, .5f, M_PAINT, rgb(0x1a1c1f), 2 | 4 | 8 | 16, &L, TF_OCC);
    m.rect(f, x - .2f, x + ww + .2f, v - .2f, v + hh + .2f, .5f, M_PAINT, rgb(0x141517), &L, TF_OCC), m.sign(f, x, x + ww, v, v + hh, .51f, id, 4.6f, 7.0f);
  }
  sides(f, W, D, H, M_PANEL, wt), roofTop(f, W, D, H, 2 + (r.f() < .4f ? 4 : 0));
}

// 古い店: 木やしっくいの2〜3階建て。かわらのひさし
void City::bldgC(const Fr& f, F W, F D, int n, int kind) {
  bool wood = r.f() < .6f;
  Mat w = wood ? M_WOOD : M_PLASTER;
  RGBA wt = wood ? rgb((const int[]){0x5a4030, 0x6e5038, 0x47382e, 0x7a6048}[r.i(4)], 170) : rgb((const int[]){0xb0a48c, 0x93897a, 0xc4bca8, 0x7e8a86}[r.i(4)], 190);
  const F gh = 3.1f, fh = 2.65f, op = 2.35f, H = gh + n * fh;
  LMap L = m.alloc(W, H, 3);
  m.rect(f, 0, W, op, gh, 0, w, wt, &L, OWN);
  shop(f, L, W, op, std::min(D - .4f, r.r(2.8f, 4)), kind);
  if (r.f() < .72f) hsign(f, L, .25f, std::min(W - .25f, 5.2f), op + .0f, hsFor(kind, r), .15f, .9f);
  // かわらのひさし
  if (r.f() < .7f) {
    F v = gh + .32f, dp = .8f;
    LMap P = m.alloc(W, 1, 2);
    m.quad(f.p(-.02f, v - .3f, dp), f.p(W + .02f, v - .3f, dp), f.p(W + .02f, v + .1f, 0), f.p(-.02f, v + .1f, 0), M_ROOF, rgb(0x5c636c), 0, 0, W, .9f, P, 0, 0, W, 1, OWN);
    m.box(f, -.02f, W + .02f, v - .38f, v - .3f, 0, dp, M_WOOD, rgb(0x4a382a), 1 | 16, &PROBE, TF_OCC);
  }
  RGBA fr = wood ? rgb(0x3c2a1c, 150) : rgb(0x8c9094, 110);
  for (int k = 0; k < n; k++) {
    F vb = gh + k * fh;
    std::vector<std::pair<F, F>> win;
    int c = std::max(1, (int)(W / 2.3f));
    for (int i = 0; i < c; i++) { F q = W * (i + .5f) / c; win.push_back({q - .8f, q + .8f}); }
    floorWall(f, L, W, vb, fh, .7f, 2.0f, win, w, wt);
    for (auto& q : win) {
      window(f, L, q.first, q.second, vb, .7f, 2.0f, 2, fr, r.i(3) ? 0xffbf7a : 0xfff0d8, r.f() < .6f ? r.r(1.4f, 3.8f) : 0);
      if (r.f() < .5f) { // 手すり
        for (int i = 0; i <= 8; i++) { F x = mix(q.first, q.second, i / 8.f); m.box(f, x - .012f, x + .012f, vb + .6f, vb + 1.05f, .1f, .12f, M_PAINT, rgb(0x3a3230), 7, &L, 0); }
        m.box(f, q.first - .05f, q.second + .05f, vb + 1.05f, vb + 1.09f, 0, .13f, M_PAINT, rgb(0x3a3230), 1 | 8 | 16, &L, 0), m.box(f, q.first - .05f, q.second + .05f, vb + .56f, vb + .6f, 0, .13f, M_PAINT, rgb(0x3a3230), 1 | 8 | 16, &L, 0);
      }
    }
    if (r.f() < .6f) ac(f, L, r.r(.1f, W - 1), vb + .02f, .06f);
  }
  if (r.f() < .55f) { int id = signId(VS[r.i(31)]); if (SIGNS[id].wm * SIGNS[id].h / SIGNS[id].w + 2.6f < H + .8f) vsign(f, L, r.i(2) ? .25f : W - .25f, 2.62f, id, .12f, .9f); }
  // ちょうちん
  if (kind == 1 || kind == 2 || kind == 9) {
    int id = signId((const char*[]){"lan_red", "lan_red", "lan_org", "lan_white"}[r.i(4)]), c = 1 + r.i(4);
    for (int i = 0; i < c; i++) lantern(f.p(.55f + i * .62f, op - .28f, .45f), id, std::atan2(f.w.x, f.w.z), .95f);
  }
  pipe(f, L, W - .12f, 0, H, rgb(0x6f6a62));
  sides(f, W, D, H, w, wt);
  // 屋根
  if (r.f() < .65f) {
    F e = .45f, rh = 1.25f;
    for (int s = 0; s < 2; s++) {
      Fr g = s ? f.back() : f;
      if (s) g.o = f.p(W, 0, -D);
      LMap P = m.alloc(W + 2 * e, D / 2 + 1, 1);
      m.quad(g.p(-e, H - .1f, e), g.p(W + e, H - .1f, e), g.p(W + e, H + rh, -D / 2), g.p(-e, H + rh, -D / 2), M_ROOF, rgb(0x555c66), 0, 0, W + 2 * e, D / 2 + e, P, 0, 0, W + 2 * e, D / 2 + 1, OWN);
      m.box(g, -e, W + e, H - .22f, H - .1f, e - .06f, e, M_WOOD, rgb(0x4a382a), 1 | 16, &PROBE, 0);
    }
    for (int s = 0; s < 2; s++) { V3 a = f.p(s ? W : 0, H - .1f, 0), b = f.p(s ? W : 0, H - .1f, -D), c = f.p(s ? W : 0, H + rh, -D / 2); V3 nn = f.u * (s ? 1.f : -1.f); uint32_t i = m.vert(a, nn, w, wt, 0, 0); m.vert(b, nn, w, wt, D, 0), m.vert(c, nn, w, wt, D / 2, rh); if (s) m.tri(i, i + 1, i + 2, TF_OCC); else m.tri(i, i + 2, i + 1, TF_OCC); }
  } else roofTop(f, W, D, H, r.i(2) ? 1 : 2);
}

// 集合住宅: ベランダが並ぶ
void City::bldgF(const Fr& f, F W, F D, int n) {
  const F gh = 3.6f, fh = 2.85f, H = gh + n * fh;
  LMap L = m.alloc(W, H, 2.5f);
  int c0[] = {0xb7a894, 0xc9c4b8, 0x9d7a66, 0x8f979c};
  RGBA wt = rgb(c0[r.i(4)]), sl = rgb(0xa9a8a2);
  Mat w = r.i(2) ? M_TILE : M_PLASTER;
  m.rect(f, 0, W, 2.6f, gh, 0, w, wt, &L, OWN);
  shop(f, L, W, 2.6f, 4, (const int[]){8, 0, 3, 7, 11}[r.i(5)]);
  if (r.f() < .5f) hsign(f, L, .3f, W * .6f, 2.62f, signId(HS[r.i(18)]), .16f, 1);
  int u = std::max(1, (int)(W / 4.2f));
  for (int k = 0; k < n; k++) {
    F vb = gh + k * fh;
    std::vector<std::pair<F, F>> win;
    for (int i = 0; i < u; i++) { F x = W * (i + .5f) / u; win.push_back({x - 1.35f, x + 1.35f}); }
    floorWall(f, L, W, vb, fh, .12f, 2.15f, win, w, wt);
    for (auto& q : win) {
      window(f, L, q.first, q.second, vb, .12f, 2.15f, 2, rgb(0x9da1a4, 90), r.i(3) ? 0xffd8a0 : 0xf0f4ff, r.f() < .5f ? r.r(1.2f, 3.4f) : 0);
      if (r.f() < .7f) ac(f, L, q.second - .1f, vb + .1f, .2f);
      if (r.f() < .35f) for (int j = 0; j < 4; j++) { F x = q.first + .2f + j * .5f; m.box(f, x, x + .42f, vb + 1.1f - r.f() * .4f, vb + 1.95f, .7f, .72f, M_PAINT, rgb((const int[]){0xd8d8dc, 0x6a7fa0, 0xb06060, 0xd8c890}[r.i(4)], 230), 1 | 32, &L, 0); } // 洗濯物
    }
    LMap B = m.alloc(W, 1.2f, 2);
    m.box(f, 0, W, vb - .12f, vb + .02f, 0, 1.15f, M_CONC, sl, 8 | 16 | 2 | 4, nullptr, TF_OCC, 1.5f);
    m.rect(f, 0, W, vb - .12f, vb + 1.08f, 1.15f, r.i(2) ? M_PANEL : M_CONC, sl, &B, OWN);
    m.rect(f.back(), -W, 0, vb, vb + 1.08f, -1.1f, M_CONC, sl, &PROBE, 0);
    m.box(f, 0, W, vb + 1.08f, vb + 1.13f, 1.08f, 1.18f, M_METAL, rgb(0x8c9094), 1 | 8 | 16, &L, 0);
    for (int i = 0; i <= u; i++) { F x = clampf(W * i / u, .05f, W - .05f); m.box(f, x - .04f, x + .04f, vb, vb + 2.2f, 0, 1.12f, M_PAINT, rgb(0xb9bab6, 190), 7, &L, TF_OCC); }
  }
  sides(f, W, D, H, w, wt), roofTop(f, W, D, H, 3);
}

// 遠くのビル: 箱だけ(窓の明かりは画面側の計算で描く)
void City::farBox(V3 c, F yaw, F W, F D, F H, int seed) {
  Fr f;
  f.u = {std::cos(yaw), 0, -std::sin(yaw)}, f.w = cross(f.u, f.v);
  f.o = c - f.u * (W / 2) + f.w * (D / 2);
  int c0[] = {0x59616a, 0x6e6a66, 0x4a5560, 0x7a7468, 0x505860};
  Rng q((uint32_t)seed + 77);
  RGBA t = rgb(c0[q.i(5)], 1 + q.i(254));
  Fr s[4] = {f, f.right(), f.back(), f.left()};
  F a0[] = {0, 0, -W, -D}, a1[] = {W, D, 0, 0}, cc[] = {0, W, D, 0};
  for (int i = 0; i < 4; i++) m.rect(s[i], a0[i], a1[i], 0, H, cc[i], M_FAR, t, &PROBE, TF_OCC);
  m.rect(f.top(), 0, W, 0, D, H, M_FAR, rgb(0x303438, 0), &PROBE, TF_OCC);
  if (H > 45) { // 航空障害灯
    for (int i = 0; i < 2; i++) { V3 p = f.p(i ? W - .5f : .5f, H + .6f, -.5f); m.cyl(p - V3(0, .3f, 0), p + V3(0, .3f, 0), .32f, .32f, 6, M_EMIT, lumA(0xff2010, 30), 0); }
  }
}
