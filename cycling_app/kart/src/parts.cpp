#include "parts.h"

// だ円の断面を、点の列にそって伸ばす。r: (横の半径, 面の中の半径)
struct Rr { F x, y; };
static void sweep(MB& m, const std::vector<V3>& p, const std::vector<Rr>& r, int n, Mat mt, RGBA t, V3 side = V3(1, 0, 0), bool cap = true) {
  int N = (int)p.size();
  std::vector<uint32_t> a, b;
  for (int i = 0; i < N; i++) {
    V3 T = norm(p[std::min(N - 1, i + 1)] - p[std::max(0, i - 1)]), S = norm(side - T * dot(side, T)), U = cross(T, S);
    Rr q = r[r.size() == 1 ? 0 : i];
    b.clear();
    for (int k = 0; k <= n; k++) {
      F A = TAU * k / n, c = std::cos(A), s = std::sin(A);
      b.push_back(m.vert(p[i] + S * (c * q.x) + U * (s * q.y), norm(S * (c / std::max(1e-4f, q.x)) + U * (s / std::max(1e-4f, q.y))), mt, t, A * .1f, i * .05f));
    }
    if (i) for (int k = 0; k < n; k++) m.tri(a[k], b[k], b[k + 1], 0), m.tri(a[k], b[k + 1], a[k + 1], 0);
    if (cap && (i == 0 || i == N - 1)) {
      V3 nn = i ? T : -T;
      uint32_t c = m.vert(p[i], nn, mt, t, 0, 0);
      std::vector<uint32_t> e;
      for (int k = 0; k <= n; k++) { F A = TAU * k / n; e.push_back(m.vert(p[i] + S * (std::cos(A) * q.x) + U * (std::sin(A) * q.y), nn, mt, t, 0, 0)); }
      for (int k = 0; k < n; k++) m.tri(c, e[k], e[k + 1], 0);
    }
    a = b;
  }
}
// なめらかな曲線の点(Catmull-Rom)
static std::vector<V3> curve(const std::vector<V3>& c, int k) {
  std::vector<V3> o;
  int n = (int)c.size();
  for (int i = 0; i < n - 1; i++)
    for (int j = 0; j < k; j++) {
      F t = (F)j / k;
      V3 a = c[std::max(0, i - 1)], b = c[i], d = c[i + 1], e = c[std::min(n - 1, i + 2)];
      o.push_back((b * 2.f + (d - a) * t + (a * 2.f - b * 5.f + d * 4.f - e) * (t * t) + (b * 3.f - a - d * 3.f + e) * (t * t * t)) * .5f);
    }
  o.push_back(c[n - 1]);
  return o;
}
static std::vector<Rr> lerpR(Rr a, Rr b, int n) { std::vector<Rr> r; for (int i = 0; i < n; i++) { F t = (F)i / (n - 1); r.push_back({mix(a.x, b.x, t), mix(a.y, b.y, t)}); } return r; }
// 軸(x 向き)のまわりに断面を回す。q: (半径, x)
static void lathe(MB& m, V3 c, const std::vector<std::pair<F, F>>& q, int n, Mat mt, RGBA t, V3 ax = V3(1, 0, 0), V3 u = V3(0, 1, 0)) {
  V3 w = cross(ax, u);
  int N = (int)q.size();
  std::vector<uint32_t> id((size_t)N * 2 * (n + 1));
  for (int i = 0; i < N - 1; i++) {
    F dr = q[i + 1].first - q[i].first, dx = q[i + 1].second - q[i].second, l = std::max(1e-6f, std::sqrt(dr * dr + dx * dx));
    for (int e = 0; e < 2; e++)
      for (int k = 0; k <= n; k++) {
        F A = TAU * k / n;
        V3 d = u * std::cos(A) + w * std::sin(A);
        // となりの面となめらかにつなぐ
        F nr = dx / l, nx = -dr / l;
        int o = e ? i + 1 : i - 1;
        if (o >= 0 && o < N - 1) { F d2 = q[o + 1].first - q[o].first, x2 = q[o + 1].second - q[o].second, l2 = std::max(1e-6f, std::sqrt(d2 * d2 + x2 * x2)); F a = x2 / l2, b = -d2 / l2; if (a * nr + b * nx > .55f) nr += a, nx += b; }
        id[(size_t)(i * 2 + e) * (n + 1) + k] = m.vert(c + d * q[i + e].first + ax * q[i + e].second, norm(d * nr + ax * nx), mt, t, A * q[i + e].first, q[i + e].second);
      }
    for (int k = 0; k < n; k++) {
      uint32_t a = id[(size_t)(i * 2) * (n + 1) + k], b = id[(size_t)(i * 2) * (n + 1) + k + 1], cc = id[(size_t)(i * 2 + 1) * (n + 1) + k + 1], d = id[(size_t)(i * 2 + 1) * (n + 1) + k];
      m.tri(a, b, cc, 0), m.tri(a, cc, d, 0);
    }
  }
}
static void ball(MB& m, V3 c, F rx, F ry, F rz, int n, Mat mt, RGBA t) {
  std::vector<uint32_t> a, b;
  for (int j = 0; j <= n; j++) {
    b.clear();
    F v = PI * j / n;
    for (int i = 0; i <= n * 2; i++) { F u = PI * i / n; V3 d(std::sin(v) * std::cos(u), std::cos(v), std::sin(v) * std::sin(u)); b.push_back(m.vert(c + V3(d.x * rx, d.y * ry, d.z * rz), norm(V3(d.x / rx, d.y / ry, d.z / rz)), mt, t, u * .3f, v * .3f)); }
    if (j) for (int i = 0; i < n * 2; i++) m.tri(a[i], b[i], b[i + 1], 0), m.tri(a[i], b[i + 1], a[i + 1], 0);
    a = b;
  }
}

struct Spec { F rim, dtx, dty, stx, sty, ttx, tty, slope; bool aero, steel; };
// エアロ / スプリント / オールラウンド / クリテリウム / どっしり
static const Spec SP[5] = {{.060f, .021f, .040f, .013f, .036f, .015f, .022f, .0f, true, false}, {.050f, .024f, .034f, .014f, .028f, .017f, .021f, .01f, true, false}, {.035f, .023f, .026f, .015f, .018f, .017f, .019f, .03f, false, false}, {.030f, .021f, .023f, .015f, .016f, .016f, .017f, .05f, false, false}, {.024f, .0165f, .0165f, .0145f, .0145f, .0145f, .0145f, .0f, false, true}};

static void frame(MB& m, const Spec& s) {
  RGBA P = rgb(0xffffff, 26), K = rgb(0x0c0c0e, 60), R = rgb(0x121214, 200);
  V3 BB = BK_BB, ST(0, .765f - s.slope, -.180f + s.slope * .3f), HB = BK_HEAD0, HT = BK_HEAD1;
  sweep(m, {HB + V3(0, -.012f, .004f), mix(HB, HT, .5f), HT}, {{.024f, .029f}, {.021f, s.aero ? .034f : .026f}, {.021f, .025f}}, 14, M_TINT, P);
  sweep(m, {HT, HT + V3(0, .028f, -.009f)}, {{.020f, .020f}}, 12, M_CARBON, K);                                          // コラム
  V3 d0 = mix(HB, HT, .14f), d1 = BB + V3(0, .012f, .012f);
  sweep(m, {d0, mix(d0, d1, .12f), mix(d0, d1, .5f), mix(d0, d1, .9f), d1}, {{s.dtx, s.dty * .9f}, {s.dtx, s.dty}, {s.dtx * 1.04f, s.dty}, {s.dtx * 1.2f, s.dty}, {s.dtx * 1.35f, s.dty * .9f}}, 16, M_TINT, P);
  // 下のチューブの、2つめの色の帯(チューブの太さの変わり方に合わせて、どこでも少しだけ外側)
  sweep(m, {mix(d0, d1, .30f), mix(d0, d1, .5f), mix(d0, d1, .62f)}, {{s.dtx * 1.045f, s.dty * 1.022f}, {s.dtx * 1.065f, s.dty * 1.022f}, {s.dtx * 1.113f, s.dty * 1.022f}}, 16, M_TINTB, rgb(0xffffff, 30), V3(1, 0, 0), false);
  V3 t0 = mix(HB, HT, .84f), t1 = ST + V3(0, -.018f, 0);
  sweep(m, {t0, mix(t0, t1, .5f), t1}, {{s.ttx * 1.15f, s.tty * 1.1f}, {s.ttx, s.tty}, {s.ttx * .95f, s.tty * .9f}}, 14, M_TINT, P);
  sweep(m, {BB, mix(BB, ST, .5f), ST}, {{s.stx * 1.3f, s.sty}, {s.stx, s.sty}, {s.stx, s.sty * .9f}}, 14, M_TINT, P);
  lathe(m, BB, {{0, -.044f}, {.024f, -.044f}, {.026f, -.03f}, {.026f, .03f}, {.024f, .044f}, {0, .044f}}, 18, M_CARBON, K);
  F sy = s.aero ? .12f : .03f;
  for (F q : {-1.f, 1.f}) {
    V3 ax(q * .066f, .335f, -.44f);
    sweep(m, curve({BB + V3(q * .030f, .0f, -.02f), BB + V3(q * .046f, .018f, -.15f), ax + V3(-q * .004f, -.004f, .06f), ax}, 4), lerpR({.0125f, .019f}, {.007f, .011f}, 13), 10, M_TINT, P);
    sweep(m, curve({ST + V3(q * .010f, -.03f - sy, .012f), ST + V3(q * .032f, -.10f - sy, -.045f), ax + V3(-q * .004f, .07f, .02f), ax}, 4), lerpR({.008f, .012f}, {.006f, .009f}, 13), 8, M_TINT, P);
    sweep(m, {ax + V3(-q * .008f, 0, 0), ax + V3(q * .006f, 0, 0)}, {{.012f, .012f}}, 10, M_CHROME, rgb(0x9a9aa0), V3(0, 1, 0));
  }
  // シートポスト・サドル
  V3 pt = BK_SAD + V3(0, -.045f, .012f);
  sweep(m, {ST + V3(0, -.03f, .008f), pt}, {{s.aero ? .012f : .0138f, s.aero ? .021f : .0138f}}, 12, M_CARBON, K);
  sweep(m, {ST, ST + V3(0, .014f, -.004f)}, {{s.stx * 1.12f, s.sty * 1.0f}}, 14, M_CHROME, rgb(0x303034));
  {
    std::vector<V3> p; std::vector<Rr> r;
    for (int i = 0; i <= 12; i++) {
      F t = i / 12.f, z = mix(-.135f, .135f, t), w = t < .45f ? mix(.071f, .050f, smooth(0, .45f, t)) : mix(.050f, .020f, smooth(.45f, .85f, t));
      if (t < .08f) w *= .80f;
      p.push_back(BK_SAD + V3(0, -.012f + .010f * std::cos((t - .5f) * 5) * .6f + (t < .15f ? .006f : 0), z)), r.push_back({w, .015f});
    }
    sweep(m, p, r, 14, M_RUBBER, R);
    for (F q : {-1.f, 1.f}) m.tube({BK_SAD + V3(q * .012f, -.026f, .11f), BK_SAD + V3(q * .021f, -.042f, .03f), BK_SAD + V3(q * .021f, -.042f, -.04f), BK_SAD + V3(q * .03f, -.024f, -.11f)}, .0035f, 6, M_CHROME, rgb(0xb0b0b8));
  }
  // 後ろの明かり・ボトルとかご
  sweep(m, {BK_SAD + V3(0, -.072f, -.052f), BK_SAD + V3(0, -.118f, -.038f)}, {{.013f, .010f}}, 8, M_CARBON, K);
  sweep(m, {BK_SAD + V3(0, -.076f, -.062f), BK_SAD + V3(0, -.114f, -.050f)}, {{.010f, .004f}}, 8, M_EMIT, rgb(0xff1408, 160));
  V3 b0 = mix(d1, d0, .26f), b1 = mix(d1, d0, .56f), up = norm(cross(V3(1, 0, 0), d0 - d1)) * -(s.dty + .036f);
  if (up.y < 0) up = -up;
  sweep(m, {b0 + up, mix(b0, b1, .72f) + up, mix(b0, b1, .80f) + up, b1 + up, mix(b0, b1, 1.05f) + up, mix(b0, b1, 1.07f) + up, mix(b0, b1, 1.16f) + up}, {{.036f, .036f}, {.036f, .036f}, {.031f, .031f}, {.034f, .034f}, {.026f, .026f}, {.012f, .012f}, {.011f, .011f}}, 14, M_TINTB, rgb(0xffffff, 110));
  for (F q : {-1.f, 1.f}) m.tube(curve({mix(b0, b1, .02f) + up * .4f + V3(q * .01f, 0, 0), mix(b0, b1, .3f) + up + V3(q * .040f, 0, 0), mix(b0, b1, .62f) + up * 1.6f + V3(q * .02f, 0, 0)}, 4), .0032f, 6, M_CARBON, K);
  // 変速機・スプロケット・チェーン(右 = -x)
  F cx = -.044f;
  static const F CG[7] = {.056f, .050f, .044f, .039f, .034f, .029f, .024f};
  for (int i = 0; i < 7; i++) lathe(m, BK_R + V3(-.022f - i * .0036f, 0, 0), {{0, .0011f}, {CG[i] * .96f, .0011f}, {CG[i], 0}, {CG[i] * .96f, -.0011f}, {0, -.0011f}}, 20, M_CHROME, rgb(0xa8a8ae));
  sweep(m, curve({BK_R + V3(-.058f, -.012f, .004f), BK_R + V3(-.062f, -.05f, .02f), BK_R + V3(-.052f, -.105f, .035f), BK_R + V3(-.040f, -.150f, .028f)}, 3), {{.008f, .012f}}, 8, M_CARBON, K);
  for (F y : {-.075f, -.150f}) lathe(m, BK_R + V3(-.036f, y, .032f), {{0, .004f}, {.018f, .004f}, {.018f, -.004f}, {0, -.004f}}, 12, M_CARBON, K);
  m.tube({BB + V3(cx, .096f, 0), BK_R + V3(-.034f, .041f, 0)}, .0036f, 5, M_CHROME, rgb(0x77777c));
  m.tube({BB + V3(cx, -.096f, 0), BK_R + V3(-.036f, -.165f, .034f), BK_R + V3(-.036f, -.140f, .012f), BK_R + V3(-.034f, -.041f, .0f)}, .0036f, 5, M_CHROME, rgb(0x77777c));
  if (s.steel) { // どっしり: 泥よけ
    std::vector<V3> p;
    for (int i = 0; i <= 14; i++) { F a = mix(-.35f, 2.9f, i / 14.f); p.push_back(BK_R + V3(0, std::sin(a) * .362f, -std::cos(a) * .362f)); }
    sweep(m, p, {{.024f, .004f}}, 8, M_TINT, P);
  }
}

static void fork(MB& m, const Spec& s) { // 原点は、フレームと同じ(ハンドルの軸で回すのは置くとき)
  RGBA P = rgb(0xffffff, 26), K = rgb(0x0c0c0e, 60), R = rgb(0x141416, 215);
  V3 c = BK_HEAD0 + V3(0, -.018f, .006f), HT = BK_HEAD1;
  sweep(m, {c + V3(0, .012f, -.003f), c + V3(0, -.02f, .004f)}, {{.026f, .026f}, {.046f, .024f}}, 14, M_TINT, P);
  for (F q : {-1.f, 1.f}) {
    sweep(m, curve({c + V3(q * .032f, -.012f, .003f), c + V3(q * .046f, -.08f, .018f), c + V3(q * .049f, -.20f, .06f), V3(q * .050f, .335f, .545f)}, 4), lerpR({s.aero ? .009f : .012f, .021f}, {.006f, .010f}, 13), 10, M_TINT, P);
    sweep(m, {V3(q * .044f, .335f, .545f), V3(q * .058f, .335f, .545f)}, {{.011f, .011f}}, 10, M_CHROME, rgb(0x9a9aa0), V3(0, 1, 0));
  }
  V3 st = HT + V3(0, .040f, -.012f), bc = st + V3(0, .006f, .100f);
  sweep(m, {st + V3(0, -.02f, .006f), st + V3(0, .018f, -.006f)}, {{.021f, .021f}}, 12, M_CARBON, K);
  sweep(m, {st, mix(st, bc, .5f), bc}, {{.018f, .018f}, {.016f, .016f}, {.022f, .018f}}, 12, M_CARBON, K);
  for (F q : {-1.f, 1.f}) {
    F y = bc.y, z = bc.z;
    auto X = [&](F a, F b, F d) { return V3(q * a, y + b, z + d); };
    sweep(m, curve({X(0, 0, 0), X(.10f, .002f, .002f), X(.165f, .002f, .012f), X(.198f, 0, .045f)}, 4), {{.0125f, .0125f}}, 10, M_CARBON, K, V3(0, 1, 0), false);
    sweep(m, curve({X(.198f, 0, .045f), X(.206f, -.012f, .085f), X(.209f, -.055f, .104f), X(.211f, -.100f, .082f), X(.212f, -.122f, .035f), X(.213f, -.126f, -.045f)}, 5), {{.0155f, .0155f}}, 12, M_RUBBER, R, V3(1, 0, 0));
    sweep(m, curve({X(.200f, .004f, .052f), X(.202f, .018f, .085f), X(.202f, .026f, .125f), X(.202f, .050f, .148f), X(.202f, .064f, .150f)}, 4), {{.016f, .017f}, {.0165f, .019f}, {.017f, .020f}, {.017f, .021f}, {.0165f, .021f}, {.016f, .021f}, {.016f, .021f}, {.0155f, .021f}, {.015f, .021f}, {.0145f, .020f}, {.014f, .019f}, {.014f, .018f}, {.013f, .018f}, {.013f, .018f}, {.013f, .017f}, {.012f, .015f}, {.009f, .010f}}, 12, M_RUBBER, R);
    sweep(m, curve({X(.203f, .030f, .150f), X(.208f, -.010f, .162f), X(.214f, -.060f, .150f), X(.219f, -.092f, .126f)}, 4), {{.007f, .0035f}}, 8, M_CARBON, rgb(0x18181a, 50), V3(1, 0, 0));
  }
  // 前の明かり・コンピューター
  sweep(m, {bc + V3(0, -.030f, -.012f), bc + V3(0, -.030f, .045f)}, {{.014f, .012f}}, 10, M_CARBON, K);
  sweep(m, {bc + V3(0, -.030f, .046f), bc + V3(0, -.030f, .049f)}, {{.012f, .010f}}, 10, M_EMIT, rgb(0xf4f8ff, 200));
  Fr f; f.o = bc + V3(0, .020f, .045f), f.u = V3(-1, 0, 0), f.v = norm(V3(0, .45f, 1)), f.w = norm(V3(0, 1, -.45f));
  m.box(f, -.026f, .026f, -.038f, .038f, 0, .012f, M_PAINT, rgb(0x0a0a0c, 60), 63, &PROBE, 0);
  m.rect(f, -.021f, .021f, -.030f, .030f, .0125f, M_EMIT, rgb(0x9fd6ff, 28), &PROBE, 0);
}

static void wheel(MB& m, const Spec& s) {
  F D = s.rim, w = s.steel ? .0165f : .0140f, R0 = .335f - w * 2 * .94f;
  std::vector<std::pair<F, F>> ty;
  for (int i = 0; i <= 10; i++) { F a = mix(-2.35f, 2.35f, i / 10.f); ty.push_back({R0 + w * .92f + std::cos(a) * w, std::sin(a) * w}); }
  lathe(m, V3(), ty, 56, M_RUBBER, s.steel ? rgb(0x2a2119, 215) : rgb(0x101011, 215));
  F ri = R0 + .006f, xo = w * .92f;
  Mat rm = s.steel ? M_CHROME : M_CARBON;
  RGBA rc = s.steel ? rgb(0xc0c0c6) : rgb(0x0b0b0d, 40);
  lathe(m, V3(), {{ri - D, -.0015f}, {ri - D + .004f, -xo * .52f}, {ri - D * .5f, -xo * 1.08f}, {ri - .004f, -xo}, {ri, -xo * .9f}}, 56, rm, rc);
  lathe(m, V3(), {{ri, xo * .9f}, {ri - .004f, xo}, {ri - D * .5f, xo * 1.08f}, {ri - D + .004f, xo * .52f}, {ri - D, .0015f}, {ri - D, -.0015f}}, 56, rm, rc);
  // リムの光る輪(夜に見やすいように)
  F g0 = ri - D * .5f;
  for (F q : {-1.f, 1.f}) lathe(m, V3(), {{g0 + .0028f, q * xo * 1.13f}, {g0 - .0028f, q * xo * 1.13f}}, 56, M_GLOW, rgb(0xffffff, 255));
  lathe(m, V3(), {{0, -.047f}, {.010f, -.047f}, {.011f, -.036f}, {.021f, -.030f}, {.021f, -.026f}, {.012f, -.020f}, {.012f, .020f}, {.021f, .026f}, {.021f, .030f}, {.011f, .036f}, {.010f, .047f}, {0, .047f}}, 16, M_CARBON, rgb(0x141416, 60));
  lathe(m, V3(.036f, 0, 0), {{.030f, .0009f}, {.070f, .0009f}, {.070f, -.0009f}, {.030f, -.0009f}}, 30, M_CHROME, rgb(0xb4b4ba));
}
static void spokes(MB& m, const Spec& s) {
  F ri = .335f - (s.steel ? .0165f : .0140f) * 1.88f + .006f - s.rim;
  int n = s.steel ? 28 : 20;
  for (int i = 0; i < n; i++) {
    F a = TAU * i / n, b = a + ((i & 2) ? .55f : -.55f), x = i & 1 ? .028f : -.028f;
    m.cyl(V3(x, std::cos(b) * .020f, std::sin(b) * .020f), V3(x * .08f, std::cos(a) * (ri + .002f), std::sin(a) * (ri + .002f)), .0012f, .0012f, 4, M_CHROME, rgb(0x707076), 0, false);
  }
}
static void crank(MB& m) { // 原点 = ボトムブラケット。角度 0 で右足が前(+z)
  F cx = -.044f;
  lathe(m, V3(cx, 0, 0), {{.074f, .0014f}, {.096f, .0014f}, {.0995f, 0}, {.096f, -.0014f}, {.074f, -.0014f}, {.074f, .0014f}}, 44, M_CHROME, rgb(0x55555a));
  lathe(m, V3(cx + .008f, 0, 0), {{.052f, .0012f}, {.070f, .0012f}, {.0725f, 0}, {.070f, -.0012f}, {.052f, -.0012f}, {.052f, .0012f}}, 36, M_CHROME, rgb(0x6a6a70));
  for (int i = 0; i < 4; i++) { F a = TAU * (i + .5f) / 4; V3 d(0, std::sin(a), std::cos(a)); sweep(m, {V3(cx - .004f, 0, 0), V3(cx - .004f, 0, 0) + d * .083f}, {{.005f, .016f}, {.004f, .010f}}, 8, M_CARBON, rgb(0x101012, 40)); }
  for (F q : {-1.f, 1.f}) { // 右(-x)が前
    F d = q < 0 ? 1.f : -1.f;
    sweep(m, {V3(q * .060f, 0, -d * .012f), V3(q * .068f, 0, d * .06f), V3(q * .074f, 0, d * .12f), V3(q * .076f, 0, d * (BK_CR + .010f))}, {{.008f, .017f}, {.008f, .016f}, {.007f, .014f}, {.007f, .011f}}, 10, M_CARBON, rgb(0x101012, 36));
  }
}

static void glasses(MB& m) { // スポーツサングラス。原点 = 頭の骨(helmet と同じ)
  const int NU = 18, NV = 5;
  auto at = [&](F u, F v, F k) { // u: -1〜1(右から左) v: 0 下 〜 1 上
    F a = u * 1.22f, x = (.0755f + k) * std::sin(a) / std::sin(1.22f), z = .1300f + k - .070f * (1 - std::cos(a)) / (1 - std::cos(1.22f));
    F y0 = .0735f + .016f * std::exp(-u * u * 38) + .012f * u * u * u * u, y1 = .1150f - .003f * u * u;
    return V3(x, mix(y0, y1, v), z - .006f * (1 - v));
  };
  for (int i = 0; i < NU; i++) for (int j = 0; j < NV; j++) {
    F u0 = -1 + 2.f * i / NU, u1 = -1 + 2.f * (i + 1) / NU, v0 = (F)j / NV, v1 = (F)(j + 1) / NV;
    V3 a = at(u0, v0, 0), b = at(u1, v0, 0), c = at(u1, v1, 0), d = at(u0, v1, 0);
    auto N = [](V3 p) { return norm(V3(p.x * 1.35f, (p.y - .094f) * 2.2f, p.z - .035f)); };
    uint32_t q[4] = {m.vert(a, N(a), M_CHROME, rgb(0x7a6cff), 0, 0), m.vert(b, N(b), M_CHROME, rgb(0x7a6cff), 0, 0), m.vert(c, N(c), M_CHROME, rgb(0xff6ab0), 0, 0), m.vert(d, N(d), M_CHROME, rgb(0xff6ab0), 0, 0)};
    m.tri(q[0], q[1], q[2], 0), m.tri(q[0], q[2], q[3], 0);
  }
  std::vector<V3> top;
  for (int i = 0; i <= NU; i++) top.push_back(at(-1 + 2.f * i / NU, 1, .001f));
  sweep(m, top, {{.0030f, .0024f}}, 6, M_CARBON, rgb(0x0a0a0c, 90), V3(0, 1, 0));
  for (F q : {-1.f, 1.f}) sweep(m, {V3(q * .0755f, .1080f, .061f), V3(q * .0835f, .1040f, .030f), V3(q * .0850f, .0960f, -.006f)}, {{.0024f, .0040f}}, 6, M_CARBON, rgb(0x0a0a0c, 90), V3(0, 1, 0));
}
static void helmet(MB& m) { // 原点 = 頭の骨。y が上、z が前。前から後ろへ流れる穴のある、空気抵抗の小さい形
  const V3 c(0, .094f, .014f);
  const int NU = 60, NV = 44;
  const F U = 1.50f, V0 = -1.36f, V1 = 1.60f;
  auto uv = [&](int i, int j) { return std::pair<F, F>(mix(-U, U, (F)i / NU), mix(V0, V1, (F)j / NV)); };
  auto at = [&](int i, int j, F k) {
    auto [u, v] = uv(i, j);
    V3 d(std::sin(u), std::cos(u) * std::cos(v), std::cos(u) * std::sin(-v));
    F tail = smooth(.5f, 1.6f, v) * .020f, side = .006f * smooth(.9f, 1.5f, std::fabs(u)) * std::cos(v), rib = .0022f * std::cos(u * 6.2f) * std::cos(u) * smooth(1.5f, .6f, std::fabs(v)); // 後ろへ細くのびる・背のすじ
    return c + V3(d.x * (.0800f + k), d.y * (.0900f + k + rib) + .010f - side, d.z * (.1060f + k * .8f + tail));
  };
  // 穴: 前から後ろへの細長い切れこみ(まん中1つ・左右に2つずつ)と、後ろの抜け穴
  auto hole = [&](int i, int j) {
    F u = std::fabs(mix(-U, U, (i + .5f) / NU)), v = mix(V0, V1, (j + .5f) / NV);
    for (int k = 0; k < 3; k++) {
      F uc = .40f * k, w = k ? .08f : .05f, a0 = -1.02f + .10f * k, a1 = .16f - .06f * k, b0 = .52f, b1 = 1.10f - .06f * k;
      if (std::fabs(u - uc) < w && ((v > a0 && v < a1) || (v > b0 && v < b1))) return true;
    }
    return false;
  };
  const F T = .020f, H = .004f;
  auto N = [&](int i, int j) { V3 du = at(std::min(i + 1, NU), j, T) - at(std::max(i - 1, 0), j, T), dv = at(i, std::min(j + 1, NV), T) - at(i, std::max(j - 1, 0), T), n = cross(dv, du); if (dot(n, at(i, j, T) - c) < 0) n = -n; return norm(n); };
  for (int j = 0; j < NV; j++)
    for (int i = 0; i < NU; i++) {
      bool g = hole(i, j);
      F k = g ? H : T, uu = std::fabs(mix(-U, U, (i + .5f) / NU)), v = mix(V0, V1, (j + .5f) / NV);
      Mat mt = g ? M_CARBON : (uu > .19f && uu < .24f) || (uu > .62f && uu < .98f && v > -.2f) || v > 1.44f ? M_TINTB : M_TINT;
      RGBA t = g ? rgb(0x050506, 150) : rgb(0xffffff, 34);
      uint32_t q[4] = {m.vert(at(i, j, k), N(i, j), mt, t, 0, 0), m.vert(at(i + 1, j, k), N(i + 1, j), mt, t, 0, 0), m.vert(at(i + 1, j + 1, k), N(i + 1, j + 1), mt, t, 0, 0), m.vert(at(i, j + 1, k), N(i, j + 1), mt, t, 0, 0)};
      m.tri(q[0], q[1], q[2], 0), m.tri(q[0], q[2], q[3], 0);
      // 穴の壁と、ふち
      auto wall = [&](int i0, int j0, int i1, int j1, F k0, F k1, Mat w, RGBA wt) { V3 p0 = at(i0, j0, k0), p1 = at(i1, j1, k0), p2 = at(i1, j1, k1), p3 = at(i0, j0, k1); m.quad(p0, p1, p2, p3, w, wt, 0, 0, .1f, .1f, PROBE, 0, 0, 0, 0, 0); };
      if (i > 0 && hole(i - 1, j) != g) wall(i, j, i, j + 1, T, H, M_CARBON, rgb(0x0c0c0e, 90));
      if (j > 0 && hole(i, j - 1) != g) wall(i, j, i + 1, j, T, H, M_CARBON, rgb(0x0c0c0e, 90));
      RGBA rim = rgb(0x0a0a0b, 160);
      if (j == 0) wall(i, 0, i + 1, 0, T, -.002f, M_CARBON, rim);
      if (j == NV - 1) wall(i, NV, i + 1, NV, T, -.002f, M_CARBON, rim);
      if (i == 0) wall(0, j, 0, j + 1, T, -.002f, M_CARBON, rim);
      if (i == NU - 1) wall(NU, j, NU, j + 1, T, -.002f, M_CARBON, rim);
    }
  // 後ろの小さな赤い明かり
  sweep(m, {c + V3(-.018f, -.004f, -.160f), c + V3(.018f, -.004f, -.160f)}, {{.008f, .005f}}, 8, M_EMIT, rgb(0xff1a0a, 120), V3(0, 1, 0));
}

const F UH = .92f, UR = .62f; // かさの高さと半径
static V3 umbP(F a, F r) { F k = std::fabs(std::cos(a * 4)), sag = 1 - .055f * (1 - k) * r; return V3(std::cos(a) * r * UR * sag, UH - .26f * r * r - .02f * (1 - k) * r * r, std::sin(a) * r * UR * sag); }
static void canopy(MB& m, Mat mt, RGBA t) { // 原点 = 持つ所。上へのびる
  const int N = 8, S = 4, J = 7;
  for (int j = 0; j < J; j++)
    for (int i = 0; i < N * S; i++) {
      F a0 = TAU * i / (N * S), a1 = TAU * (i + 1) / (N * S), r0 = (F)j / J, r1 = (F)(j + 1) / J;
      V3 p[4] = {umbP(a0, r0), umbP(a1, r0), umbP(a1, r1), umbP(a0, r1)};
      uint32_t q[4];
      for (int k = 0; k < 4; k++) q[k] = m.vert(p[k], norm(V3(p[k].x * .9f, .55f, p[k].z * .9f)), (Mat)(j == J - 1 && mt == M_TINT ? M_TINTB : mt), t, p[k].x, p[k].z);
      m.tri(q[0], q[1], q[2], 0), m.tri(q[0], q[2], q[3], 0);
    }
}
static void umbRod(MB& m) {
  m.tube({V3(0, -.04f, 0), V3(0, UH + .05f, 0)}, .0055f, 8, M_CHROME, rgb(0xc8c8d0));
  m.tube(curve({V3(0, .10f, 0), V3(0, -.06f, 0), V3(0, -.105f, .02f), V3(0, -.10f, .055f), V3(0, -.07f, .06f)}, 4), .012f, 8, M_RUBBER, rgb(0x1a1a1e, 120));
  for (int i = 0; i < 8; i++) { F a = TAU * i / 8; m.tube({V3(0, UH - .04f, 0), umbP(a, .5f) + V3(0, -.006f, 0), umbP(a, 1) + V3(0, -.004f, 0)}, .0022f, 4, M_CHROME, rgb(0x90909a)); m.tube({V3(0, UH - .34f, 0), umbP(a, .55f) + V3(0, -.008f, 0)}, .002f, 4, M_CHROME, rgb(0x90909a)); }
}

void buildParts(MB& m, Range* r) {
  auto put = [&](int id, auto fn) { int a = (int)m.ix.size(); fn(); r[id] = {a, (int)m.ix.size() - a}; };
  for (int i = 0; i < 5; i++) {
    put(PT_FRAME + i, [&] { frame(m, SP[i]); });
    put(PT_FORK + i, [&] { fork(m, SP[i]); });
    put(PT_WHEEL + i, [&] { wheel(m, SP[i]); });
    put(PT_SPOKE + i, [&] { spokes(m, SP[i]); });
  }
  put(PT_CRANK, [&] { crank(m); });
  put(PT_PEDAL, [&] { sweep(m, {V3(-.030f, 0, 0), V3(.030f, 0, 0)}, {{.028f, .006f}}, 10, M_CARBON, rgb(0x101012, 70), V3(0, 0, 1)); });
  put(PT_HELMET, [&] { helmet(m); });
  put(PT_GLASS, [&] { glasses(m); });
  put(PT_ROD, [&] { umbRod(m); });
  put(PT_CANOPY, [&] { canopy(m, M_TINT, rgb(0xffffff, 130)); });
  put(PT_COIN, [&] { // 歯車のコイン
    const int T = 14;
    std::vector<V3> o, i2;
    for (int k = 0; k < T * 4; k++) { F a = TAU * k / (T * 4), q = (k % 4 < 2) ? .245f : .208f; o.push_back(V3(0, std::cos(a) * q, std::sin(a) * q)), i2.push_back(V3(0, std::cos(a) * .128f, std::sin(a) * .128f)); }
    int n = (int)o.size();
    RGBA g = rgb(0xffc23c, 60);
    for (int k = 0; k < n; k++) {
      int l = (k + 1) % n;
      V3 h(.024f, 0, 0);
      m.quad(i2[k] + h, o[k] + h, o[l] + h, i2[l] + h, M_CHROME, g, 0, 0, .1f, .1f, PROBE, 0, 0, 0, 0, 0), m.quad(i2[l] - h, o[l] - h, o[k] - h, i2[k] - h, M_CHROME, g, 0, 0, .1f, .1f, PROBE, 0, 0, 0, 0, 0);
      m.quad(o[k] - h, o[l] - h, o[l] + h, o[k] + h, M_CHROME, g, 0, 0, .1f, .1f, PROBE, 0, 0, 0, 0, 0), m.quad(i2[l] - h, i2[k] - h, i2[k] + h, i2[l] + h, M_CHROME, g, 0, 0, .1f, .1f, PROBE, 0, 0, 0, 0, 0);
    }
    lathe(m, V3(), {{.040f, .030f}, {.075f, .030f}, {.080f, .022f}, {.080f, -.022f}, {.075f, -.030f}, {.040f, -.030f}, {.040f, .030f}}, 28, M_CHROME, g);
    for (int k = 0; k < 4; k++) { F a = TAU * k / 4; V3 d(0, std::cos(a), std::sin(a)); sweep(m, {d * .07f, d * .14f}, {{.012f, .016f}}, 6, M_CHROME, g); }
    for (F q : {-1.f, 1.f}) lathe(m, V3(), {{.172f, q * .0262f}, {.160f, q * .0262f}}, 36, M_EMIT, rgb(0xffd060, 90));
  });
  put(PT_CONE, [&] {
    Fr f;
    m.box(f, -.20f, .20f, 0, .035f, -.20f, .20f, M_RUBBER, rgb(0x17171a, 200), 31, &PROBE, 0);
    auto ring = [&](F y0, F y1, int c, int a) { auto q = [](F y) { return mix(.150f, .030f, (y - .035f) / .465f); }; lathe(m, V3(), {{q(y0), y0}, {q(y1), y1}}, 24, M_PAINT, rgb(c, a), V3(0, 1, 0), V3(1, 0, 0)); };
    ring(.035f, .15f, 0xff4a12, 90), ring(.15f, .235f, 0xf6f6f6, 60), ring(.235f, .325f, 0xff4a12, 90), ring(.325f, .40f, 0xf6f6f6, 60), ring(.40f, .50f, 0xff4a12, 90);
    static const int C[6] = {0xff4d6a, 0xffd23f, 0x3fd0ff, 0x7dff6a, 0xff8ae0, 0xffffff};
    Rng g(5);
    for (int i = 0; i < 26; i++) { F a = g.r(0, TAU), q = g.r(.02f, .12f); V3 p(std::cos(a) * q, .50f + g.r(0, .15f), std::sin(a) * q); V3 u(g.r(-1, 1), g.r(-1, 1), g.r(-1, 1)); u = norm(u) * .026f; V3 w = norm(cross(u, V3(.3f, 1, .2f))) * .014f; m.quad(p - u - w, p + u - w, p + u + w, p - u + w, M_PAINT, rgb(C[i % 6], 100), 0, 0, .1f, .1f, PROBE, 0, 0, 0, 0, 0); }
  });
  put(PT_BOTTLE, [&] { // 横に転がるボトル(軸 = x)
    lathe(m, V3(0, .15f, 0), {{0, -.21f}, {.125f, -.21f}, {.145f, -.19f}, {.145f, -.02f}, {.125f, .01f}, {.125f, .05f}, {.145f, .08f}, {.145f, .13f}, {.12f, .16f}}, 26, M_PAINT, rgb(0x2f8fff, 60));
    lathe(m, V3(0, .15f, 0), {{.12f, .16f}, {.125f, .165f}, {.125f, .20f}, {.05f, .215f}, {.045f, .25f}, {0, .255f}}, 22, M_PAINT, rgb(0xf4f6fa, 90));
    lathe(m, V3(0, .15f, 0), {{.1465f, -.15f}, {.1465f, -.07f}}, 26, M_EMIT, rgb(0x5ad8ff, 110));
  });
  put(PT_FIRE, [&] { // ねずみ花火
    std::vector<V3> p;
    for (int i = 0; i <= 44; i++) { F a = i * .42f, q = .05f + a * .0085f; p.push_back(V3(std::cos(a) * q, 0, std::sin(a) * q)); }
    sweep(m, p, {{.020f, .017f}}, 8, M_PAINT, rgb(0xe02848, 110), V3(0, 1, 0));
    for (int i = 4; i < 44; i += 5) ball(m, p[i], .024f, .021f, .024f, 6, M_PAINT, rgb(0xffd23f, 90));
    ball(m, p.back(), .045f, .045f, .045f, 8, M_EMIT, rgb(0xffb050, 240));
  });
  put(PT_COMET, [&] { ball(m, V3(), .30f, .30f, .30f, 6, M_CHROME, rgb(0x74ceff, 60)); for (int i = 0; i < 6; i++) { F a = TAU * i / 6; m.cyl(V3(std::cos(a) * .3f, 0, std::sin(a) * .3f), V3(std::cos(a) * .62f, 0, std::sin(a) * .62f), .09f, .004f, 6, M_CHROME, rgb(0xa8e4ff, 60), 0); } });
  put(PT_BOXIN, [&] { // カプセルの中の、光るボトル
    lathe(m, V3(), {{0, -.17f}, {.075f, -.17f}, {.085f, -.155f}, {.085f, .02f}, {.072f, .045f}, {.072f, .06f}, {.085f, .08f}, {.085f, .105f}, {.066f, .125f}, {.066f, .145f}, {.026f, .155f}, {.024f, .185f}, {0, .19f}}, 20, M_GLOW, rgb(0xffffff, 200), V3(0, 1, 0), V3(1, 0, 0));
    for (F y : {-.36f, .36f}) lathe(m, V3(), {{.292f, y - .012f}, {.305f, y}, {.292f, y + .012f}, {.279f, y}, {.292f, y - .012f}}, 30, M_GLOW, rgb(0xffffff, 255), V3(0, 1, 0), V3(1, 0, 0));
  });
  put(PT_BUBBLE, [&] { ball(m, V3(0, .30f, 0), .20f, .20f, .20f, 14, M_PAINT, rgb(0xffb6e6, 40)); m.cyl(V3(0, .48f, 0), V3(0, .56f, 0), .05f, .05f, 12, M_CHROME, rgb(0xd0d0d8), 0); ball(m, V3(0, .60f, 0), .03f, .03f, .03f, 8, M_GLOW, rgb(0xffffff, 255)); });
  // ---- すける物 ----
  put(PT_BLUR, [&] { for (F q : {-1.f, 1.f}) lathe(m, V3(), {{.262f, q * .004f}, {.021f, q * .027f}}, 40, M_BLUR, rgb(0xa0a0aa, 60)); });
  put(PT_BOX, [&] { std::vector<std::pair<F, F>> q; for (int i = 0; i <= 8; i++) { F a = PI / 2 * i / 8; q.push_back({std::sin(a) * .29f, -.36f - std::cos(a) * .16f}); } for (int i = 0; i <= 8; i++) { F a = PI / 2 * i / 8; q.push_back({std::cos(a) * .29f, .36f + std::sin(a) * .16f}); } lathe(m, V3(), q, 30, M_HOLO, rgb(0xffffff, 255), V3(0, 1, 0), V3(1, 0, 0)); });
  put(PT_FOAM, [&] { ball(m, V3(0, .30f, 0), .34f, .34f, .34f, 16, M_HOLO, rgb(0xffffff, 200)); });
  put(PT_RING, [&] { lathe(m, V3(), {{1, -.42f}, {1.02f, 0}, {1, .42f}}, 64, M_GLOW, rgb(0xffffff, 160), V3(0, 1, 0), V3(1, 0, 0)); });
  put(PT_SHELL, [&] { ball(m, V3(0, .85f, 0), .62f, 1.02f, .95f, 18, M_HOLO, rgb(0xffffff, 255)); });
  put(PT_VINYL, [&] { canopy(m, M_HOLO, rgb(0xe8f4ff, 90)); });
}
