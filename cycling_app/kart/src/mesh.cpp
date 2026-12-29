#include "mesh.h"
#include <map>
#include <string>

LMap MB::alloc(F W, F H, F den, F a0, F b0) {
  int w = std::max(2, (int)std::ceil(W * den - 0.01f) + 1), h = std::max(2, (int)std::ceil(H * den - 0.01f) + 1);
  w = std::min(w, LMW - 2), h = std::min(h, 1022);
  const int P = 1; // まわりに1画素あける(となりの面の色がにじまない)
  int bw = w + P * 2, bh = h + P * 2, best = -1;
  int want = bh <= 8 ? bh : bh <= 24 ? (bh + 1) / 2 * 2 : (bh + 7) / 8 * 8;
  for (size_t i = 0; i < shelves.size(); i++)
    if (shelves[i].h == want && shelves[i].x + bw <= LMW) { best = (int)i; break; }
  if (best < 0) shelves.push_back({lmh, want, 0}), lmh += want, best = (int)shelves.size() - 1;
  Shelf& s = shelves[best];
  LMap L;
  L.x = s.x + P + 0.5f, L.y = s.y + P + 0.5f, L.k = (w - 1) / std::max(W, 1e-3f), L.l = (h - 1) / std::max(H, 1e-3f), L.a0 = a0, L.b0 = b0;
  s.x += bw;
  return L;
}
static inline int8_t s8(F v) { return (int8_t)std::lround(clampf(v, -1, 1) * 127); }
uint32_t MB::vert(V3 p, V3 n, Mat m, RGBA t, F u, F w) {
  Vtx q;
  q.x = p.x, q.y = p.y, q.z = p.z, q.nx = s8(n.x), q.ny = s8(n.y), q.nz = s8(n.z), q.m = m;
  F k = m == M_SIGN || m == M_POSTER ? 4.f : 256.f;
  q.u = (int16_t)clampf(std::floor(u * k + 0.5f), -32767, 32767), q.v = (int16_t)clampf(std::floor(w * k + 0.5f), -32767, 32767);
  q.lu = q.lv = 65535, q.r = t.r, q.g = t.g, q.b = t.b, q.a = t.a;
  v.push_back(q);
  return (uint32_t)v.size() - 1;
}
void MB::tri(uint32_t a, uint32_t b, uint32_t c, int fl) { ix.push_back(a), ix.push_back(b), ix.push_back(c), tf.push_back((uint8_t)fl); }
// 光の地図の縦は、できあがるまで大きさが決まらないので、画素の番号のまま入れておき、最後に割る
void MB::quad(V3 a, V3 b, V3 c, V3 d, Mat m, RGBA t, F u0, F v0, F u1, F v1, const LMap& L, F a0, F b0, F a1, F b1, int fl) {
  V3 n = norm(cross(b - a, d - a) + cross(d - c, b - c));
  uint32_t i = vert(a, n, m, t, u0, v0);
  vert(b, n, m, t, u1, v0), vert(c, n, m, t, u1, v1), vert(d, n, m, t, u0, v1);
  if (!L.probe()) {
    F X0 = L.x + (a0 - L.a0) * L.k, X1 = L.x + (a1 - L.a0) * L.k, Y0 = L.y + (b0 - L.b0) * L.l, Y1 = L.y + (b1 - L.b0) * L.l;
    auto q = [](F f) { return (uint16_t)clampf(std::floor(f * 16 + 0.5f), 0, 65534); }; // 1/16 画素
    v[i].lu = q(X0), v[i].lv = q(Y0), v[i + 1].lu = q(X1), v[i + 1].lv = q(Y0), v[i + 2].lu = q(X1), v[i + 2].lv = q(Y1), v[i + 3].lu = q(X0), v[i + 3].lv = q(Y1);
  }
  tri(i, i + 1, i + 2, fl), tri(i, i + 2, i + 3, fl);
}
void MB::rect(const Fr& f, F u0, F u1, F v0, F v1, F w, Mat m, RGBA t, const LMap* L, int fl, F den) {
  if (u1 - u0 < 1e-4f || v1 - v0 < 1e-4f) return;
  LMap own;
  if (!L) own = alloc(u1 - u0, v1 - v0, den, u0, v0), L = &own, fl |= TF_OWN;
  // 左手系の座標でも、必ず w の向きが表になるようにする
  bool fl2 = dot(cross(f.u, f.v), f.w) < 0;
  if (fl2) quad(f.p(u1, v0, w), f.p(u0, v0, w), f.p(u0, v1, w), f.p(u1, v1, w), m, t, u1, v0, u0, v1, *L, u1, v0, u0, v1, fl);
  else quad(f.p(u0, v0, w), f.p(u1, v0, w), f.p(u1, v1, w), f.p(u0, v1, w), m, t, u0, v0, u1, v1, *L, u0, v0, u1, v1, fl);
}
void MB::face(const Fr& g, F a0, F a1, F b0, F b1, F c, Mat m, RGBA t, const LMap& L, F la0, F la1, F lb0, F lb1, int fl) {
  if (a1 - a0 < 1e-4f || b1 - b0 < 1e-4f) return;
  quad(g.p(a0, b0, c), g.p(a1, b0, c), g.p(a1, b1, c), g.p(a0, b1, c), m, t, a0, b0, a1, b1, L, la0, lb0, la1, lb1, fl);
}
void MB::box(const Fr& f, F u0, F u1, F v0, F v1, F w0, F w1, Mat m, RGBA t, int faces, const LMap* L, int fl, F den) {
  // L があるとき(壁の飾り)は、どの面も「壁のその場所」の光を使う
  auto side = [&](const Fr& g, F a0, F a1, F b0, F b1, F c, F lu0, F lu1, F lv0, F lv1) {
    if (a1 - a0 < 1e-4f || b1 - b0 < 1e-4f) return;
    if (!L) { rect(g, a0, a1, b0, b1, c, m, t, nullptr, fl, den); return; }
    bool h = dot(cross(g.u, g.v), g.w) < 0;
    if (h) quad(g.p(a1, b0, c), g.p(a0, b0, c), g.p(a0, b1, c), g.p(a1, b1, c), m, t, a1, b0, a0, b1, *L, lu1, lv0, lu0, lv1, fl);
    else quad(g.p(a0, b0, c), g.p(a1, b0, c), g.p(a1, b1, c), g.p(a0, b1, c), m, t, a0, b0, a1, b1, *L, lu0, lv0, lu1, lv1, fl);
  };
  if (faces & 1) side(f, u0, u1, v0, v1, w1, u0, u1, v0, v1);
  if (faces & 2) side(f.right(), -w1, -w0, v0, v1, u1, u1, u1, v0, v1);
  if (faces & 4) side(f.left(), w0, w1, v0, v1, -u0, u0, u0, v0, v1);
  if (faces & 8) side(f.top(), u0, u1, -w1, -w0, v1, u0, u1, v1, v1);
  if (faces & 16) side(f.bottom(), u0, u1, w0, w1, -v0, u0, u1, v0, v0);
  if (faces & 32) side(f.back(), -u1, -u0, v0, v1, -w0, u1, u0, v0, v1);
}
int signId(const char* name) {
  static std::map<std::string, int> M;
  if (M.empty()) for (int i = 0; i < SIGN_N; i++) M[SIGNS[i].name] = i;
  auto it = M.find(name);
  return it == M.end() ? 0 : it->second;
}
void MB::sign(const Fr& f, F u0, F u1, F v0, F v1, F w, int id, F lum, F bake, bool lit, const LMap* L, bool flip) {
  const SignDef& s = SIGNS[id];
  F x0 = s.x + 0.5f, x1 = s.x + s.w - 0.5f, y0 = s.y + s.h - 0.5f, y1 = s.y + 0.5f;
  if (flip) std::swap(x0, x1);
  RGBA t = lit ? lumA(s.kind == 'L' || s.kind == 'B' ? 0xfffffe : 0xffffff, lum * s.lum) : rgb(0xffffff); // 青が 254 なら、つぶつぶの LED 画面
  LMap own;
  int fl = TF_OCC | (lit ? TF_LIGHT : 0);
  if (!L && !lit) own = alloc(u1 - u0, v1 - v0, 3, u0, v0), L = &own, fl |= TF_OWN;
  quad(f.p(u0, v0, w), f.p(u1, v0, w), f.p(u1, v1, w), f.p(u0, v1, w), lit ? M_SIGN : M_POSTER, t, x0, y0, x1, y1, L ? *L : PROBE, u0, v0, u1, v1, fl);
  if (lit && bake > 0) {
    F k = bake * s.lum;
    lights.push_back({f.p(u0, v0, w + 0.01f), f.u * (u1 - u0), f.v * (v1 - v0), s.r * k, s.g * k, s.b * k});
  }
}
void MB::emit(const Fr& f, F u0, F u1, F v0, F v1, F w, int hex, F lum, F bake) {
  rect(f, u0, u1, v0, v1, w, M_EMIT, lumA(hex, lum), &PROBE, TF_OCC | (bake > 0 ? TF_LIGHT : 0));
  if (bake > 0) {
    auto lin = [](int c) { return std::pow(c / 255.f, 2.2f); };
    V3 a = f.p(u0, v0, w + 0.005f), e1 = f.u * (u1 - u0), e2 = f.v * (v1 - v0);
    if (dot(cross(e1, e2), f.w) < 0) std::swap(e1, e2);
    lights.push_back({a, e1, e2, lin(hex >> 16 & 255) * bake, lin(hex >> 8 & 255) * bake, lin(hex & 255) * bake});
  }
}
void MB::tube(const std::vector<V3>& p, F r, int sides, Mat m, RGBA t, int fl, F taper) {
  if (p.size() < 2) return;
  V3 h(0, 1, 0);
  uint32_t base = 0;
  F L = 0;
  for (size_t i = 0; i < p.size(); i++) {
    V3 d = norm(p[std::min(i + 1, p.size() - 1)] - p[i ? i - 1 : 0]);
    V3 a = cross(d, std::fabs(d.y) > 0.95f ? V3(1, 0, 0) : h);
    a = norm(a);
    V3 b = cross(a, d);
    if (i) L += len(p[i] - p[i - 1]);
    F rr = r * mix(1.f, taper, (F)i / (p.size() - 1));
    uint32_t q = (uint32_t)v.size();
    for (int s = 0; s <= sides; s++) {
      F an = TAU * s / sides;
      V3 n = a * std::cos(an) + b * std::sin(an);
      vert(p[i] + n * rr, n, m, t, rr * an, L);
    }
    if (i)
      for (int s = 0; s < sides; s++) tri(base + s, q + s, q + s + 1, fl), tri(base + s, q + s + 1, base + s + 1, fl);
    base = q;
  }
}
void MB::cyl(V3 a, V3 b, F r0, F r1, int sides, Mat m, RGBA t, int fl, bool cap) {
  tube({a, b}, r0, sides, m, t, fl, r0 > 1e-5f ? r1 / r0 : 1);
  if (!cap) return;
  V3 d = norm(b - a), x = norm(cross(d, std::fabs(d.y) > 0.95f ? V3(1, 0, 0) : V3(0, 1, 0))), y = cross(x, d);
  uint32_t c = vert(b, d, m, t, 0, 0);
  for (int s = 0; s <= sides; s++) {
    F an = TAU * s / sides;
    vert(b + (x * std::cos(an) + y * std::sin(an)) * r1, d, m, t, r1 * std::cos(an), r1 * std::sin(an));
    if (s) tri(c, c + s + 1, c + s, fl);
  }
}
std::vector<Chunk> chunkify(MB& m, F cell) {
  struct K { int kind, x, z; uint32_t t; };
  size_t n = m.ix.size() / 3;
  std::vector<K> k(n);
  for (size_t i = 0; i < n; i++) {
    const Vtx &a = m.v[m.ix[i * 3]], &b = m.v[m.ix[i * 3 + 1]], &c = m.v[m.ix[i * 3 + 2]];
    F x = (a.x + b.x + c.x) / 3, z = (a.z + b.z + c.z) / 3;
    F far = a.m == M_FAR ? 4 : 1; // 遠くの建物は大きくまとめる
    k[i] = {a.m == M_GLASS ? 1 : 0, (int)std::floor(x / (cell * far)) + (far > 1 ? 1000 : 0), (int)std::floor(z / (cell * far)), (uint32_t)i};
  }
  std::stable_sort(k.begin(), k.end(), [](const K& a, const K& b) { return a.kind != b.kind ? a.kind < b.kind : a.x != b.x ? a.x < b.x : a.z < b.z; });
  std::vector<uint32_t> ix(m.ix.size());
  std::vector<uint8_t> tf(n);
  std::vector<Chunk> out;
  for (size_t i = 0; i < n; i++) {
    if (!i || k[i].kind != k[i - 1].kind || k[i].x != k[i - 1].x || k[i].z != k[i - 1].z) out.push_back({V3(1e9f, 1e9f, 1e9f), V3(-1e9f, -1e9f, -1e9f), (int)i * 3, 0, k[i].kind});
    Chunk& c = out.back();
    for (int j = 0; j < 3; j++) {
      uint32_t q = m.ix[k[i].t * 3 + j];
      ix[i * 3 + j] = q;
      const Vtx& p = m.v[q];
      c.lo = {std::min(c.lo.x, p.x), std::min(c.lo.y, p.y), std::min(c.lo.z, p.z)}, c.hi = {std::max(c.hi.x, p.x), std::max(c.hi.y, p.y), std::max(c.hi.z, p.z)};
    }
    tf[i] = m.tf[k[i].t], c.count += 3;
  }
  m.ix.swap(ix), m.tf.swap(tf);
  return out;
}
