#include "tex.h"
const F TEX_M[TEX_N] = {2, 1.6f, 3.6f, 3.6f, .95f, .96f, 2.4f, 1.2f, 1, .9f, 1.12f, 1.06f, 2.4f, 2, .8f, 2};
enum { ASPHALT, WALK, CONC, PANEL, TILE, BRICK, PLASTER, GRANITE, METAL, SHUTTER, WOOD, ROOF, FLOOR, STONE, WTILE, DECK };
static int N = 0;
static std::vector<F> NS[4]; // くり返せる乱れ: 0 こまかい / 1 中 / 2 大きい / 3 とても大きい
static inline F hs(int x, int y, int k) { return hashf(x + k * 7919, y - k * 104729); }
static F tnoise(F x, F y, int p, int k) { // 周期 p の乱れ(0〜1)
  int xi = (int)std::floor(x), yi = (int)std::floor(y);
  F fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  auto w = [&](int a) { return ((a % p) + p) % p; };
  return mix(mix(hs(w(xi), w(yi), k), hs(w(xi + 1), w(yi), k), u), mix(hs(w(xi), w(yi + 1), k), hs(w(xi + 1), w(yi + 1), k), u), v);
}
void texInit(int size) {
  if (N == size) return;
  N = size;
  const int base[4] = {128, 32, 8, 3}, oct[4] = {3, 4, 5, 5};
  for (int q = 0; q < 4; q++) {
    NS[q].assign((size_t)N * N, 0);
    F a = .5f, tot = 0;
    int p = base[q];
    for (int o = 0; o < oct[q] && p <= N / 2; o++, a *= .52f, p *= 2) {
      tot += a;
      for (int y = 0; y < N; y++) for (int x = 0; x < N; x++) NS[q][(size_t)y * N + x] += a * tnoise((F)x * p / N, (F)y * p / N, p, q * 10 + o);
    }
    for (F& v : NS[q]) v /= tot;
  }
}
static inline F nz(int q, int x, int y) { return NS[q][(size_t)(y & (N - 1)) * N + (x & (N - 1))]; }
struct Px { F h; V3 c; F r; F ao = 1; }; // 高さ(mm)・色(sRGB 0〜1)・ざらつき
static inline V3 hx(int c) { return {(c >> 16) / 255.f, (c >> 8 & 255) / 255.f, (c & 255) / 255.f}; }
// 粒(石)のもよう: いちばん近い石までの距離と、その石の番号
static void grains(F u, F v, int p, int k, F& d1, F& d2, uint32_t& id) {
  F x = u * p, y = v * p;
  int xi = (int)std::floor(x), yi = (int)std::floor(y);
  d1 = d2 = 9;
  id = 0;
  for (int j = -1; j <= 1; j++)
    for (int i = -1; i <= 1; i++) {
      int a = ((xi + i) % p + p) % p, b = ((yi + j) % p + p) % p;
      uint32_t h = hash2(a + k * 977, b + k * 331);
      F dx = xi + i + .15f + .7f * ((h & 255) / 255.f) - x, dy = yi + j + .15f + .7f * ((h >> 8 & 255) / 255.f) - y, d = dx * dx + dy * dy;
      if (d < d1) d2 = d1, d1 = d, id = h; else if (d < d2) d2 = d;
    }
  d1 = std::sqrt(d1), d2 = std::sqrt(d2);
}
// 目地: e は目地のまん中からの距離(mm)。0(目地)〜1(面)
static inline F joint(F e, F w, F s) { return smooth(w * .5f, w * .5f + s, e); }
static inline F fr(F x) { return x - std::floor(x); }

static Px shade(int L, int x, int y) {
  F u = (F)x / N, v = (F)y / N, M = TEX_M[L] * 1000; // mm
  F X = u * M, Y = v * M;
  F n0 = nz(0, x, y), n1 = nz(1, x, y), n2 = nz(2, x, y), n3 = nz(3, x, y);
  F m2 = nz(2, x + 311, y + 97);
  Px p{0, V3(.5f, .5f, .5f), .8f};
  switch (L) {
    case ASPHALT: case DECK: {
      F d1, d2, e1, e2; uint32_t id, i2;
      grains(u, v, L == DECK ? 230 : 190, 1, d1, d2, id), grains(u, v, 420, 2, e1, e2, i2);
      F big = (id >> 20 & 255) / 255.f, st = smooth(.62f, .18f, d1) * smooth(.02f, .25f, d2 - d1), s2 = smooth(.6f, .2f, e1);
      p.h = st * (1.6f + big * 1.5f) + s2 * .7f + (n2 - .5f) * 5 + (n1 - .5f) * 1.6f;
      F g = .19f + st * (.05f + .13f * big * big) + s2 * .03f + (n2 - .5f) * .07f + (n3 - .5f) * .06f;
      V3 t = mix(V3(1, 1.0f, 1.03f), V3(1.06f, 1.0f, .93f), (id >> 12 & 255) / 255.f);
      p.c = t * g, p.r = .74f + .2f * (1 - st) - n2 * .08f, p.ao = .72f + .28f * st;
      F ck = std::fabs(nz(2, x * 1 + 900, y + 400) - .5f), c2 = smooth(.0045f, .0f, ck) * smooth(.52f, .62f, m2); // ひび
      p.h -= c2 * 3, p.c = p.c * (1 - .55f * c2);
      break;
    }
    case WALK: { // 互いちがいに組んだブロック(200×100mm)
      int cx = (int)std::floor(X / 100), cy = (int)std::floor(Y / 100);
      int k = (((cx - cy) % 4) + 4) % 4; // 矢はず張り
      auto w16 = [](int a) { return a & 15; };
      F ex, ey; int id;
      F fx = X - cx * 100, fy = Y - cy * 100;
      if (k == 0) ex = fx, ey = std::min(fy, 100 - fy), id = w16(cx) * 31 + cy * 17; else if (k == 1) ex = 100 - fx, ey = std::min(fy, 100 - fy), id = w16(cx - 1) * 31 + cy * 17;
      else if (k == 2) ex = std::min(fx, 100 - fx), ey = 100 - fy, id = cx * 13 + w16(cy) * 57 + 999; else ex = std::min(fx, 100 - fx), ey = fy, id = cx * 13 + w16(cy + 1) * 57 + 999;
      F e = std::min(ex, ey), j = joint(e, 4, 4), r = hashf(id, 7), r2 = hashf(id, 19);
      p.h = j * 4 + (n0 - .5f) * .9f * j + (r - .5f) * 1.6f * j + (n2 - .5f) * 2;
      V3 c = r2 < .55f ? hx(0x8a8782) : r2 < .82f ? hx(0x77706a) : hx(0x9a948a);
      p.c = mix(hx(0x2c2b29), c * (.86f + .24f * r) * (.84f + .32f * n1) * (.9f + .2f * n0), j) * (.8f + .4f * n3);
      p.r = mix(.95f, .72f + .1f * n1, j), p.ao = .5f + .5f * j;
      break;
    }
    case CONC: { // 型わくのあと(1800×900)と、まるい穴
      F fx = std::fmod(X, 1800.f), fy = std::fmod(Y, 900.f), e = std::min(std::min(fx, 1800 - fx), std::min(fy, 900 - fy)), j = joint(e, 2, 5);
      F hx_ = std::fmod(X + 225, 450.f) - 225, hy = std::fmod(Y + 225, 450.f) - 225; (void)hx_;
      F qx = std::fmod(X, 600.f) - 300, qy = std::fmod(Y, 450.f) - 225, hd = std::sqrt(qx * qx + qy * qy); (void)hy;
      F hole = smooth(16, 12, hd);
      F pore = smooth(.70f, .78f, n0) * .7f;
      p.h = j * 1.2f - hole * 9 - pore * 1.6f + (n1 - .5f) * 1.2f + (n2 - .5f) * 2.4f;
      F st = nz(3, x, y / 6), g = .60f + (n2 - .5f) * .16f + (n3 - .5f) * .16f + (n1 - .5f) * .06f - hole * .22f - pore * .12f - (1 - j) * .1f - smooth(.55f, .75f, st) * .12f;
      p.c = mix(V3(1, .985f, .95f), V3(.94f, .97f, 1), n3) * g, p.r = .82f - .12f * n2, p.ao = 1 - hole * .6f - (1 - j) * .2f;
      break;
    }
    case PANEL: { // 外壁パネル(幅600)
      F fx = std::fmod(X, 600.f), fy = std::fmod(Y, 1800.f), e = std::min(std::min(fx, 600 - fx), std::min(fy, 1800 - fy) + 2), j = joint(e, 9, 3);
      int id = (int)(X / 600) + (int)(Y / 1800) * 7;
      F st = nz(2, x, y / 8);
      p.h = j * 7 + (n0 - .5f) * .8f + (n2 - .5f) * 1.5f;
      p.c = V3(1, 1, 1) * (.78f + .05f * hashf(id, 3) + (n2 - .5f) * .08f - smooth(.52f, .8f, st) * .13f) * mix(.42f, 1.f, j), p.r = .62f + .14f * n1, p.ao = .45f + .55f * j;
      break;
    }
    case TILE: { // ビルの外壁によくある、二丁掛けの小さなタイル(95×45)
      F fx = std::fmod(X, 95.f), fy = std::fmod(Y, 47.5f), e = std::min(std::min(fx, 95 - fx), std::min(fy, 47.5f - fy)), j = joint(e, 5, 1.6f);
      int id = (int)(X / 95) * 37 + (int)(Y / 47.5f) * 101;
      F r = hashf(id, 5), r2 = hashf(id, 9);
      p.h = j * 2.6f + (r - .5f) * .7f * j + (n1 - .5f) * .5f;
      p.c = mix(hx(0x6f6c66), V3(1, 1, 1) * (.80f + .13f * r + (n1 - .5f) * .06f) * (r2 > .94f ? .84f : 1.f), j) * (.9f + .2f * n3), p.r = mix(.9f, .24f + .16f * r2 + .1f * n1, j), p.ao = .55f + .45f * j;
      break;
    }
    case BRICK: { // れんがタイル(240×68)、半分ずらし
      F ch = 960 / 14.f;
      int row = (int)(Y / ch);
      F xx = X + (row & 1 ? 120 : 0), fx = std::fmod(xx, 240.f), fy = Y - row * ch, e = std::min(std::min(fx, 240 - fx), std::min(fy, ch - fy)), j = joint(e + (n0 - .5f) * 2, 9, 2.5f);
      int id = ((int)(xx / 240) % 4) * 53 + row * 97;
      F r = hashf(id, 5), r2 = hashf(id, 11);
      p.h = j * 5 + (n0 - .5f) * 1.6f * j + (r - .5f) * 1.2f * j;
      p.c = mix(hx(0x7a746c), mix(V3(.98f, .94f, .92f), V3(.66f, .60f, .60f), r * r) * (.8f + .3f * n1) * (r2 > .9f ? .7f : 1.f), j) * (.88f + .24f * n3), p.r = mix(.95f, .72f + .14f * n1, j), p.ao = .5f + .5f * j;
      break;
    }
    case PLASTER: {
      F ck = smooth(.004f, 0, std::fabs(nz(2, x + 200, y + 700) - .5f)) * smooth(.5f, .6f, m2), st = nz(2, x, y / 7);
      F peel = smooth(.70f, .73f, nz(2, x + 555, y + 333));
      p.h = (n0 - .5f) * 2.2f + (n1 - .5f) * 2.4f + (n2 - .5f) * 3 - ck * 2 - peel * 2.4f;
      p.c = mix(V3(1, .99f, .97f) * (.84f + (n1 - .5f) * .12f + (n2 - .5f) * .16f - smooth(.5f, .78f, st) * .2f), V3(.60f, .57f, .52f) * (.8f + .4f * n0), peel) * (1 - ck * .5f), p.r = .88f, p.ao = 1 - ck * .3f;
      break;
    }
    case GRANITE: {
      F fx = std::fmod(X, 600.f), fy = std::fmod(Y, 600.f), e = std::min(std::min(fx, 600 - fx), std::min(fy, 600 - fy)), j = joint(e, 5, 1.5f), d1, d2; uint32_t id;
      grains(u, v, 230, 5, d1, d2, id);
      F s = (id >> 9 & 255) / 255.f;
      p.h = j * 3;
      p.c = mix(hx(0x222222), V3(1, 1, 1) * (s < .2f ? .52f : s < .7f ? .68f : .82f) * (.86f + .3f * n1), j), p.r = mix(.9f, .13f + .06f * n1 + .05f * s, j), p.ao = .5f + .5f * j;
      break;
    }
    case METAL: {
      F b = nz(0, x / 12, y * 1), d = smooth(.62f, .8f, nz(2, x, y));
      p.h = (b - .5f) * .25f + (n2 - .5f) * .8f, p.c = mul(V3(.80f, .81f, .83f) * (.86f + .18f * b + .1f * (n2 - .5f)), mix(V3(1, 1, 1), V3(.62f, .48f, .38f), d * .6f)), p.r = .34f + .2f * n1 + d * .35f;
      break;
    }
    case SHUTTER: { // シャッターの羽根(75mm)
      F fy = fr(Y / 75), q = std::sin(PI * std::min(1.f, fy * 1.12f)), g = smooth(.0f, .06f, fy) * smooth(1.f, .93f, fy), st = nz(2, x, y / 9);
      p.h = q * 7 * g + (n2 - .5f) * 3, p.c = mix(V3(1, 1, 1), V3(.82f, .66f, .52f), smooth(.66f, .8f, m2) * .7f) * ((.76f + .1f * q + (n1 - .5f) * .07f - smooth(.5f, .8f, st) * .2f) * mix(.35f, 1.f, g)), p.r = .44f + .22f * n1, p.ao = .5f + .5f * g;
      break;
    }
    case WOOD: { // 縦の板(140mm)
      int id = (int)(X / 140);
      F fx = std::fmod(X, 140.f), e = std::min(fx, 140 - fx), j = joint(e, 4, 2), r = hashf(id, 3), off = hashf(id, 8) * 1024;
      F w = nz(1, x, (int)(y / 7 + off)), g = std::sin((fx * .16f + w * 9 + nz(2, x, (int)(y / 3 + off)) * 5) * 2.0f) * .5f + .5f, f2 = nz(0, x, (int)(y / 14 + off));
      p.h = j * 6 + g * 1.0f + f2 * .8f;
      p.c = mix(V3(.12f, .10f, .09f), mix(V3(1, .97f, .93f), V3(.62f, .55f, .50f), g * .5f + f2 * .4f) * (.74f + .3f * r) * (.84f + .3f * n2), j), p.r = .66f + .2f * g, p.ao = .4f + .6f * j;
      break;
    }
    case ROOF: { // かわら(265×265)
      F fx = fr(X / 265), row = Y / 265, fy = fr(row);
      F w = std::cos(fx * TAU) * .5f + .5f, lip = smooth(0, .07f, fy);
      int id = (int)(X / 265) * 7 + (int)row * 31;
      p.h = w * 26 + (1 - fy) * 16 * lip + (n1 - .5f) * 2;
      p.c = V3(1, 1, 1.02f) * (.62f + .16f * hashf(id, 2) + (n1 - .5f) * .12f) * mix(.35f, 1.f, lip) * (.8f + .24f * w), p.r = .36f + .2f * n1, p.ao = mix(.35f, 1.f, lip) * (.7f + .3f * w);
      break;
    }
    case FLOOR: { // 商店街の床のタイル(300mm)
      int cx = (int)(X / 300), cy = (int)(Y / 300);
      F fx = X - cx * 300, fy = Y - cy * 300, e = std::min(std::min(fx, 300 - fx), std::min(fy, 300 - fy)), j = joint(e, 5, 1.5f), d1, d2; uint32_t id;
      grains(u, v, 300, 9, d1, d2, id);
      F s = (id >> 9 & 255) / 255.f, r = hashf(cx * 13 + cy * 57, 4);
      int k = (cx + cy) & 3;
      V3 c = k == 0 ? hx(0x8d6f58) : k == 2 ? hx(0x6f7076) : hx(0xb5aa98);
      p.h = j * 2.2f + (r - .5f) * .6f * j;
      p.c = mix(hx(0x3d3a36), c * (.82f + .22f * s) * (.92f + .12f * r) * (.84f + .3f * n2), j), p.r = mix(.8f, .2f + .16f * n1 + .1f * n3, j), p.ao = .6f + .4f * j;
      break;
    }
    case STONE: { // 石だたみ(大小の四角い石)
      F bx = 250, by = 200;
      int row = (int)(Y / by);
      F xx = X + hashf(row, 77) * bx * 2, fx = std::fmod(xx, 2000.f);
      int c = (int)(fx / bx);
      F lx = fx - c * bx, ly = Y - row * by, sh = (hashf(c + row * 9, 21) - .5f) * 70; (void)sh;
      F e = std::min(std::min(lx, bx - lx), std::min(ly, by - ly)) + (n1 - .5f) * 10, j = joint(e, 12, 9), r = hashf(c + row * 11, 5);
      F dome = sat(e / 60);
      p.h = j * 8 + dome * 5 + (n1 - .5f) * 5 * j + (n0 - .5f) * 1.6f + (r - .5f) * 4 * j;
      p.c = mix(V3(.13f, .125f, .12f), mix(hx(0x6e6e70), hx(0x5a5450), r) * (.72f + .5f * n1) * (.85f + .3f * n0), j), p.r = mix(.95f, .62f + .16f * n1, j), p.ao = .4f + .6f * j;
      break;
    }
    case WTILE: { // 地下道の白いタイル(100mm)
      F fx = std::fmod(X, 100.f), fy = std::fmod(Y, 100.f), e = std::min(std::min(fx, 100 - fx), std::min(fy, 100 - fy)), j = joint(e, 4, 1.6f);
      int id = (int)(X / 100) * 37 + (int)(Y / 100) * 101;
      F r = hashf(id, 5), st = nz(2, x, y / 8);
      p.h = j * 2.2f + (r - .5f) * .9f * j + (n2 - .5f) * .8f;
      p.c = mix(hx(0x77736a), V3(.97f, .98f, .96f) * (.88f + .09f * r) * (r > .97f ? .8f : 1.f), j) * (1 - smooth(.5f, .8f, st) * .2f), p.r = mix(.85f, .1f + .1f * n1, j), p.ao = .6f + .4f * j;
      break;
    }
  }
  return p;
}
void texLayer(int L, uint8_t* A, uint8_t* B) {
  static std::vector<F> H;
  H.resize((size_t)N * N);
  F lo = 1e9f, hi = -1e9f;
  for (int y = 0; y < N; y++)
    for (int x = 0; x < N; x++) {
      size_t o = (size_t)y * N + x;
      Px p = shade(L, x, y);
      H[o] = p.h, lo = std::min(lo, p.h), hi = std::max(hi, p.h);
      auto b = [](F v) { return (uint8_t)(sat(v) * 255 + .5f); };
      A[o * 4] = b(p.c.x), A[o * 4 + 1] = b(p.c.y), A[o * 4 + 2] = b(p.c.z), B[o * 4 + 2] = b(p.r), B[o * 4 + 3] = b(p.ao);
    }
  F mm = TEX_M[L] * 1000 / N; // 1画素の大きさ
  for (int y = 0; y < N; y++)
    for (int x = 0; x < N; x++) {
      size_t o = (size_t)y * N + x;
      auto h = [&](int i, int j) { return H[(size_t)((y + j) & (N - 1)) * N + ((x + i) & (N - 1))]; };
      F dx = (h(1, 0) - h(-1, 0)) / (2 * mm), dy = (h(0, 1) - h(0, -1)) / (2 * mm), l = 1 / std::sqrt(dx * dx + dy * dy + 1);
      B[o * 4] = (uint8_t)(clampf(-dx * l * .5f + .5f, 0, 1) * 255 + .5f), B[o * 4 + 1] = (uint8_t)(clampf(-dy * l * .5f + .5f, 0, 1) * 255 + .5f);
      A[o * 4 + 3] = (uint8_t)((H[o] - lo) / std::max(1e-3f, hi - lo) * 255 + .5f);
    }
}
void texAvg(const uint8_t* A, F out[3]) {
  double s[3] = {0, 0, 0};
  int c = 0;
  for (size_t i = 0; i < (size_t)N * N; i += 37, c++) for (int k = 0; k < 3; k++) { F v = A[i * 4 + k] / 255.f; s[k] += v <= .04045f ? v / 12.92f : std::pow((v + .055f) / 1.055f, 2.4f); }
  for (int k = 0; k < 3; k++) out[k] = (F)(s[k] / c);
}
void ripples(uint8_t* out, int S, int FR) {
  // 雨つぶ: 場所と始まる時間がばらばらの輪。くり返せる
  struct D { F x, y, t, a; };
  Rng r(5);
  std::vector<D> d;
  for (int i = 0; i < 46; i++) d.push_back({r.f(), r.f(), r.f(), r.r(.5f, 1)});
  std::vector<F> H((size_t)S * S);
  for (int f = 0; f < FR; f++) {
    std::fill(H.begin(), H.end(), 0);
    for (const D& q : d) {
      F age = (F)f / FR - q.t;
      age -= std::floor(age);
      F R = .012f + age * .15f, am = q.a * (1 - age) * (1 - age) * smooth(0, .06f, age);
      if (am < .004f) continue;
      int c = (int)((R + .03f) * S) + 1, cx = (int)(q.x * S), cy = (int)(q.y * S);
      for (int j = -c; j <= c; j++)
        for (int i = -c; i <= c; i++) {
          F l = std::sqrt((F)(i * i + j * j)) / S, w = (l - R) / .011f;
          if (w < -3.2f || w > 1.6f) continue;
          H[(size_t)((cy + j) & (S - 1)) * S + ((cx + i) & (S - 1))] += am * std::sin(w * 3.0f) * std::exp(-w * w * .5f);
        }
    }
    for (int y = 0; y < S; y++)
      for (int x = 0; x < S; x++) {
        auto h = [&](int i, int j) { return H[(size_t)((y + j) & (S - 1)) * S + ((x + i) & (S - 1))]; };
        uint8_t* o = out + ((size_t)f * S * S + (size_t)y * S + x) * 2;
        o[0] = (uint8_t)(clampf((h(1, 0) - h(-1, 0)) * .6f + .5f, 0, 1) * 255 + .5f), o[1] = (uint8_t)(clampf((h(0, 1) - h(0, -1)) * .6f + .5f, 0, 1) * 255 + .5f);
      }
  }
}
