// 光の計算の道具(手元の機械で動かす。ブラウザには入れない)
//   bake view <out.ppm> <w> <h> <spp> s d h  s2 d2 h2 fov      … コースの上のカメラから見た絵
//   bake lm <出力の場所> <spp>                                  … 光の地図
//   bake sh <出力の場所> <spp>                                  … 3D の光の格子
//   bake hash                                                  … wasm と同じ形かを確かめる
// 街の形は、ブラウザと同じ C++ をそのまま使う
#include <embree4/rtcore.h>
#include <webp/decode.h>
#include <dlfcn.h>
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <functional>
#include <mutex>
#include <string>
#include <thread>
#include "../src/city.h"
#include "../src/tex.h"

struct Rnd { // xorshift(スレッドごと)
  uint64_t s;
  explicit Rnd(uint64_t a) : s(a * 0x9E3779B97F4A7C15ull + 0x1234567) { u(), u(); }
  uint32_t u() { s ^= s << 13, s ^= s >> 7, s ^= s << 17; return (uint32_t)(s >> 32); }
  F f() { return (u() >> 8) * (1.f / 16777216.f); }
};
static void par(int n, const std::function<void(int, Rnd&)>& fn, const char* label = nullptr) {
  std::atomic<int> k{0};
  std::vector<std::thread> T;
  int nt = std::max(1u, std::thread::hardware_concurrency());
  for (int q = 0; q < nt; q++)
    T.emplace_back([&, q] {
      for (;;) {
        int i = k++;
        if (i >= n) break;
        Rnd r(i * 7919ull + 17 + q);
        fn(i, r);
        if (label && i % std::max(1, n / 10) == 0) fprintf(stderr, "%s %d%%\n", label, (int)(100ll * i / n));
      }
    });
  for (auto& t : T) t.join();
}
static F lin1(int c) { static F T[256]; static bool ok = false; if (!ok) { for (int i = 0; i < 256; i++) { F v = i / 255.f; T[i] = v <= .04045f ? v / 12.92f : std::pow((v + .055f) / 1.055f, 2.4f); } ok = true; } return T[c]; }

struct Scene {
  Track t;
  MB m;
  std::vector<V3> crowd; std::vector<F> crowdYaw;
  RTCDevice dev; RTCScene sc;
  std::vector<uint32_t> map[2]; // embree の三角形の番号 → もとの番号(0: ふつう / 1: ガラス)
  std::vector<uint8_t> sign; int sw = 0, sh = 0;
  struct Hit { V3 p, ng, ns; const Vtx *a, *b, *c; F u, v, d; int prim; bool glass, back; };
  V3 avg[TEX_N];
  void texAverage() {
    texInit(512);
    std::vector<uint8_t> A(512 * 512 * 4), B(A.size());
    for (int i = 0; i < TEX_N; i++) { F o[3]; texLayer(i, A.data(), B.data()), texAvg(A.data(), o), avg[i] = {o[0], o[1], o[2]}; }
  }
  bool load() {
    texAverage();
    if (!buildCourse(t, 0)) return false;
    const char* sp = getenv("KT_SCENE");
    FILE* q0 = sp ? fopen(sp, "rb") : nullptr;
    if (q0) { // ブラウザと同じ形(tools/dump.cjs が書き出した物)
      int h[6];
      if (fread(h, 4, 6, q0) != 6) return false;
      m.v.resize(h[0]), m.ix.resize(h[1]), m.tf.resize(h[2]), m.lights.resize(h[3]), m.lmh = h[5];
      std::vector<F> cr(h[4] * 4);
      bool ok = fread((void*)m.v.data(), 28, h[0], q0) == (size_t)h[0] && fread(m.ix.data(), 4, h[1], q0) == (size_t)h[1] && fread(m.tf.data(), 1, h[2], q0) == (size_t)h[2] && fread((void*)m.lights.data(), sizeof(Light), h[3], q0) == (size_t)h[3] && fread(cr.data(), 16, h[4], q0) == (size_t)h[4];
      fclose(q0);
      if (!ok) return false;
      for (int i = 0; i < h[4]; i++) crowd.push_back({cr[i * 4], cr[i * 4 + 1], cr[i * 4 + 2]}), crowdYaw.push_back(cr[i * 4 + 3]);
    } else {
      City c(m, t);
      c.build();
      crowd = c.crowd, crowdYaw = c.crowdYaw;
      chunkify(m, 32);
    }
    fprintf(stderr, "verts %zu tris %zu lights %zu crowd %zu lm %dx%d\n", m.v.size(), m.ix.size() / 3, m.lights.size(), crowd.size(), MB::LMW, m.lmh);
    std::ifstream f(getenv("KT_SIGNS") ? getenv("KT_SIGNS") : "assets/kart/signs.webp", std::ios::binary);
    std::vector<uint8_t> b((std::istreambuf_iterator<char>(f)), {});
    uint8_t* q = WebPDecodeRGB(b.data(), b.size(), &sw, &sh);
    if (!q) return false;
    sign.assign(q, q + (size_t)sw * sh * 3), WebPFree(q);
    dev = rtcNewDevice("threads=4"), sc = rtcNewScene(dev);
    rtcSetSceneBuildQuality(sc, RTC_BUILD_QUALITY_HIGH);
    for (int g = 0; g < 2; g++) {
      for (size_t i = 0; i < m.ix.size() / 3; i++) {
        bool gl = m.v[m.ix[i * 3]].m == M_GLASS;
        if (gl == (g == 1)) map[g].push_back((uint32_t)i);
      }
      if (map[g].empty()) continue;
      RTCGeometry G = rtcNewGeometry(dev, RTC_GEOMETRY_TYPE_TRIANGLE);
      F* v = (F*)rtcSetNewGeometryBuffer(G, RTC_BUFFER_TYPE_VERTEX, 0, RTC_FORMAT_FLOAT3, 12, m.v.size());
      for (size_t i = 0; i < m.v.size(); i++) v[i * 3] = m.v[i].x, v[i * 3 + 1] = m.v[i].y, v[i * 3 + 2] = m.v[i].z;
      uint32_t* x = (uint32_t*)rtcSetNewGeometryBuffer(G, RTC_BUFFER_TYPE_INDEX, 0, RTC_FORMAT_UINT3, 12, map[g].size());
      for (size_t i = 0; i < map[g].size(); i++) for (int k = 0; k < 3; k++) x[i * 3 + k] = m.ix[map[g][i] * 3 + k];
      rtcSetGeometryMask(G, g ? 2 : 1);
      rtcCommitGeometry(G), rtcAttachGeometryByID(sc, G, g), rtcReleaseGeometry(G);
    }
    rtcCommitScene(sc);
    lightGrid();
    return true;
  }
  bool trace(V3 o, V3 d, Hit& h, int mask = 1, F tn = 1e-3f) const {
    RTCRayHit r;
    r.ray.org_x = o.x, r.ray.org_y = o.y, r.ray.org_z = o.z, r.ray.dir_x = d.x, r.ray.dir_y = d.y, r.ray.dir_z = d.z;
    r.ray.tnear = tn, r.ray.tfar = 1e9f, r.ray.mask = mask, r.ray.flags = 0, r.ray.time = 0;
    r.hit.geomID = RTC_INVALID_GEOMETRY_ID, r.hit.instID[0] = RTC_INVALID_GEOMETRY_ID;
    rtcIntersect1(sc, &r);
    if (r.hit.geomID == RTC_INVALID_GEOMETRY_ID) return false;
    h.prim = map[r.hit.geomID][r.hit.primID], h.glass = r.hit.geomID == 1;
    const uint32_t* x = &m.ix[h.prim * 3];
    h.a = &m.v[x[0]], h.b = &m.v[x[1]], h.c = &m.v[x[2]], h.u = r.hit.u, h.v = r.hit.v, h.d = r.ray.tfar;
    h.p = o + d * h.d;
    h.ng = norm(cross(V3(h.b->x - h.a->x, h.b->y - h.a->y, h.b->z - h.a->z), V3(h.c->x - h.a->x, h.c->y - h.a->y, h.c->z - h.a->z)));
    F w = 1 - h.u - h.v;
    h.ns = norm(V3(h.a->nx * w + h.b->nx * h.u + h.c->nx * h.v, h.a->ny * w + h.b->ny * h.u + h.c->ny * h.v, h.a->nz * w + h.b->nz * h.u + h.c->nz * h.v));
    h.back = dot(h.ng, d) > 0;
    if (h.back) h.ns = -h.ns, h.ng = -h.ng;
    return true;
  }
  bool shadow(V3 o, V3 d, F dist) const {
    RTCRay r;
    r.org_x = o.x, r.org_y = o.y, r.org_z = o.z, r.dir_x = d.x, r.dir_y = d.y, r.dir_z = d.z, r.tnear = 1e-3f, r.tfar = dist, r.mask = 1, r.flags = 0, r.time = 0;
    rtcOccluded1(sc, &r);
    return r.tfar < 0;
  }
  void uv(const Hit& h, F& u, F& v) const { F w = 1 - h.u - h.v; u = h.a->u * w + h.b->u * h.u + h.c->u * h.v, v = h.a->v * w + h.b->v * h.u + h.c->v * h.v; }
  V3 signTex(F x, F y) const { int i = clampf(x, 0, sw - 1), j = clampf(y, 0, sh - 1); const uint8_t* p = &sign[((size_t)j * sw + i) * 3]; return {lin1(p[0]), lin1(p[1]), lin1(p[2])}; }
  static V3 tint(const Vtx& a) { return {lin1(a.r), lin1(a.g), lin1(a.b)}; }
  V3 albedo(const Hit& h) const {
    V3 c = tint(*h.a);
    F u, v;
    if (h.a->m < TEX_N) return mul(c, avg[h.a->m]);
    switch (h.a->m) {
      case M_MARK: return c * .6f; case M_WATER: return V3(.012f, .016f, .02f);
      case M_WINDOW: return V3(.03f, .03f, .035f); case M_FAR: return c * .5f; case M_EMIT: case M_SIGN: case M_NEON: return V3(.05f, .05f, .05f);
      case M_POSTER: uv(h, u, v); return mul(signTex(u / 4, v / 4), c) * .8f;
      default: return c * .8f;
    }
  }
  static F lumOf(const Vtx& a) { F q = a.a / 255.f; return q * q * 60; }
  // 見たときの明るさ(disp)と、まわりを照らす計算での明るさ
  V3 emission(const Hit& h, bool disp) const {
    if (h.back) return {};
    F u, v;
    switch (h.a->m) {
      case M_SIGN: if (!disp) return {}; uv(h, u, v); return signTex(u / 4, v / 4) * lumOf(*h.a);
      case M_EMIT: return (!disp && (m.tf[h.prim] & TF_LIGHT)) ? V3() : tint(*h.a) * lumOf(*h.a);
      case M_NEON: return (!disp && (m.tf[h.prim] & TF_LIGHT)) ? V3() : tint(*h.a) * (lumOf(*h.a) * .4f);
      case M_WINDOW: return tint(*h.a) * (lumOf(*h.a) * .5f);
      default: return {};
    }
  }
  // 空: 街の明かりを受けた雨雲
  static V3 sky(V3 d) { F q = std::exp(-std::max(0.f, d.y) * 4.f); return V3(.024f, .034f, .058f) + V3(.070f, .048f, .066f) * q; }

  // ---- 明かりの選び方: 升ごとに、よく効く明かりを先に ----
  static constexpr F GC = 5;
  int gx = 0, gy = 0, gz = 0;
  V3 g0;
  struct Cell { std::vector<std::pair<int, F>> l; F tot = 0; };
  std::vector<Cell> cells;
  std::vector<F> gcdf;
  F gtot = 0;
  static F power(const Light& l) { return ::len(cross(l.e1, l.e2)) * (l.r * .35f + l.g * .5f + l.b * .15f); }
  void lightGrid() {
    g0 = {-260, -10, -260}, gx = 106, gz = 106, gy = 11;
    cells.assign(gx * gy * gz, {});
    int n = (int)m.lights.size();
    gcdf.resize(n);
    for (int i = 0; i < n; i++) gtot += power(m.lights[i]), gcdf[i] = gtot;
    par(gx * gz, [&](int k, Rnd&) {
      int x = k % gx, z = k / gx;
      std::vector<std::pair<F, int>> q;
      for (int y = 0; y < gy; y++) {
        V3 c = g0 + V3((x + .5f) * GC, (y + .5f) * GC, (z + .5f) * GC);
        q.clear();
        for (int i = 0; i < n; i++) {
          const Light& l = m.lights[i];
          V3 o = l.p + (l.e1 + l.e2) * .5f, d = c - o, nn = norm(cross(l.e1, l.e2));
          F D2 = len2(d);
          if (D2 > 130 * 130) continue;
          F D = std::sqrt(D2), cs = dot(d, nn) / std::max(D, .1f);
          cs = sat(cs + GC * .9f / std::max(D, 1.f)); // 升の中のどこかで当たればよい
          if (cs <= 0) continue;
          q.push_back({power(l) * cs / std::max(D2, GC * GC * .4f), i});
        }
        size_t top = std::min<size_t>(q.size(), 72);
        std::partial_sort(q.begin(), q.begin() + top, q.end(), std::greater<>());
        Cell& e = cells[(z * gy + y) * gx + x];
        for (size_t i = 0; i < top; i++) e.tot += q[i].first, e.l.push_back({q[i].second, e.tot});
      }
    });
  }
  const Cell* cellAt(V3 p) const {
    int x = (int)((p.x - g0.x) / GC), y = (int)((p.y - g0.y) / GC), z = (int)((p.z - g0.z) / GC);
    if (x < 0 || y < 0 || z < 0 || x >= gx || y >= gy || z >= gz) return nullptr;
    return &cells[(z * gy + y) * gx + x];
  }
  // 明かりを1つ選んで、その向きと、届く明るさ(÷ 確率)を返す
  bool pick(V3 p, Rnd& r, V3& wi, F& dist, V3& L) const {
    const Cell* c = cellAt(p);
    int id;
    F pl = 0, lw = c && c->tot > 0 ? .88f : 0;
    if (r.f() < lw) {
      F q = r.f() * c->tot;
      auto it = std::lower_bound(c->l.begin(), c->l.end(), q, [](const std::pair<int, F>& a, F b) { return a.second < b; });
      if (it == c->l.end()) --it;
      id = it->first;
    } else id = (int)(std::lower_bound(gcdf.begin(), gcdf.end(), r.f() * gtot) - gcdf.begin()), id = std::min(id, (int)gcdf.size() - 1);
    if (lw > 0) { F prev = 0; for (auto& e : c->l) { if (e.first == id) { pl = (e.second - prev) / c->tot; break; } prev = e.second; } }
    const Light& l = m.lights[id];
    F pr = lw * pl + (1 - lw) * power(l) / gtot;
    V3 q = l.p + l.e1 * r.f() + l.e2 * r.f(), nn = cross(l.e1, l.e2);
    F A = ::len(nn);
    if (A < 1e-9f || pr <= 0) return false;
    nn = nn * (1 / A);
    wi = q - p;
    F D2 = len2(wi);
    dist = std::sqrt(D2), wi = wi * (1 / std::max(dist, 1e-5f));
    F cl = -dot(wi, nn);
    if (cl <= 0) return false;
    F k = cl * A / (std::max(D2, .02f) * pr);
    L = V3(l.r, l.g, l.b) * k;
    dist -= .02f;
    return true;
  }
  static V3 cosDir(V3 n, Rnd& r) {
    F a = TAU * r.f(), z = r.f(), q = std::sqrt(z);
    V3 t = std::fabs(n.y) < .9f ? norm(cross(n, V3(0, 1, 0))) : norm(cross(n, V3(1, 0, 0))), b = cross(n, t);
    return norm(t * (q * std::cos(a)) + b * (q * std::sin(a)) + n * std::sqrt(std::max(0.f, 1 - z)));
  }
  // p に届く光を1本ぶん。戻り値は放射照度 / π(= 白い面の明るさ)。dir: 光の来た向き(明るさで重み)
  V3 gather(V3 p, V3 n, Rnd& r, int bounce, V3* dir = nullptr, bool* inside = nullptr) const {
    V3 E, thr(1, 1, 1), P = p, N = n;
    for (int b = 0; b <= bounce; b++) {
      V3 wi, L;
      F d;
      if (pick(P, r, wi, d, L)) {
        F c = dot(N, wi);
        if (c > 0 && !shadow(P + N * .004f, wi, d)) {
          V3 q = mul(thr, L) * (c / PI);
          F mx = std::max(q.x, std::max(q.y, q.z));
          if (b && mx > 6) q = q * (6 / mx); // 点の光りすぎをおさえる
          E += q;
          if (dir && !b) *dir += wi * (q.x * .3f + q.y * .5f + q.z * .2f);
        }
      }
      V3 d2 = cosDir(N, r);
      Hit h;
      V3 q;
      if (!trace(P + N * .004f, d2, h)) { q = mul(thr, sky(d2)); E += q; if (dir && !b) *dir += d2 * (q.x * .3f + q.y * .5f + q.z * .2f); break; }
      if (h.back) { if (!b && inside) *inside = true; break; } // 形のうら側(中)は暗い
      q = mul(thr, emission(h, false)) * 1.4f;
      E += q;
      if (dir && !b) *dir += d2 * (q.x * .3f + q.y * .5f + q.z * .2f);
      thr = mul(thr, albedo(h));
      F pc = std::max(thr.x, std::max(thr.y, thr.z));
      if (b > 0) { F s = std::min(.95f, pc * 2.5f); if (r.f() > s) break; thr = thr * (1 / s); }
      P = h.p, N = h.ns;
    }
    return E;
  }
};

#include "view.inl"
#include "maps.inl"

int main(int c, char** v) {
  Scene* s = new Scene;
  if (!s->load()) { fprintf(stderr, "読めません\n"); return 1; }
  std::string md = c > 1 ? v[1] : "";
  if (md == "view") return view(*s, c - 2, v + 2);
  if (md == "lm") return bakeLM(*s, v[2], atoi(v[3]));
  if (md == "sh") return bakeSH(*s, v[2], atoi(v[3]));
  if (md == "hash") return geoHash(*s);
  return 0;
}
