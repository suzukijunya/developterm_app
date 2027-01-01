// 選手の服を作る道具: 体のモデル(assets/rider/rider.glb)の上に、本物のように別の布をかぶせ、こぐ姿勢で布を落ち着かせて、しわまで出した形を書き出す。
//   入力: body.bin(体の点・骨・こぐ姿勢の行列。rider.glb と、ガレージの姿勢から作る)  出力: assets/rider/wear.bin
//   g++ -O3 -march=native -std=c++20 -fopenmp wear.cpp -o wear && ./wear body.bin wear.raw && gzip -9 -c wear.raw > wear.bin
// 長さは cm。もとの姿勢: 上が +z、前が -y、右が -x
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <map>
#include <numeric>
#include <random>
#include <string>
#include <unordered_map>
#include <vector>
using namespace std;
using D = double;

struct V {
  D x = 0, y = 0, z = 0;
  V operator+(V b) const { return {x + b.x, y + b.y, z + b.z}; }
  V operator-(V b) const { return {x - b.x, y - b.y, z - b.z}; }
  V operator*(D k) const { return {x * k, y * k, z * k}; }
  V& operator+=(V b) { x += b.x, y += b.y, z += b.z; return *this; }
  V& operator-=(V b) { x -= b.x, y -= b.y, z -= b.z; return *this; }
};
static D dot(V a, V b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static V cross(V a, V b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
static D len(V a) { return sqrt(dot(a, a)); }
static V unit(V a) { D l = len(a); return l > 1e-12 ? a * (1 / l) : V{0, 0, 1}; }
static V mix(V a, V b, D t) { return a + (b - a) * t; }
static D clampd(D v, D a, D b) { return max(a, min(b, v)); }
static D sst(D a, D b, D x) { D t = clampd((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
using T3 = array<int, 3>;
struct M4 { D e[16]; V at(V p) const { return {e[0] * p.x + e[4] * p.y + e[8] * p.z + e[12], e[1] * p.x + e[5] * p.y + e[9] * p.z + e[13], e[2] * p.x + e[6] * p.y + e[10] * p.z + e[14]}; } V dir(V p) const { return {e[0] * p.x + e[4] * p.y + e[8] * p.z, e[1] * p.x + e[5] * p.y + e[9] * p.z, e[2] * p.x + e[6] * p.y + e[10] * p.z}; } };
static M4 affInv(const M4& m) {
  V a{m.e[0], m.e[1], m.e[2]}, b{m.e[4], m.e[5], m.e[6]}, c{m.e[8], m.e[9], m.e[10]}, t{m.e[12], m.e[13], m.e[14]};
  V r0 = cross(b, c), r1 = cross(c, a), r2 = cross(a, b);
  D d = dot(a, r0), k = 1 / d;
  M4 o{};
  o.e[0] = r0.x * k, o.e[4] = r0.y * k, o.e[8] = r0.z * k, o.e[1] = r1.x * k, o.e[5] = r1.y * k, o.e[9] = r1.z * k, o.e[2] = r2.x * k, o.e[6] = r2.y * k, o.e[10] = r2.z * k, o.e[15] = 1;
  V q = o.dir(t);
  o.e[12] = -q.x, o.e[13] = -q.y, o.e[14] = -q.z;
  return o;
}

// ---- 体 ----
static int NV, NT, NB, NP;
static vector<V> bP, bN, bone;
static vector<array<int, 4>> bJ;
static vector<array<float, 4>> bW;
static vector<array<int, 4>> bT;
static vector<string> bName;
static vector<vector<M4>> pose;
static int bi(const string& n) { for (int i = 0; i < NB; i++) if (bName[i] == n) return i; fprintf(stderr, "no bone %s\n", n.c_str()); exit(1); }

struct Mesh { vector<V> p; vector<T3> t; };
static vector<V> normals(const vector<V>& p, const vector<T3>& t) {
  vector<V> n(p.size());
  for (auto& q : t) { V c = cross(p[q[1]] - p[q[0]], p[q[2]] - p[q[0]]); for (int k : q) n[k] += c; }
  for (auto& v : n) v = unit(v);
  return n;
}
static vector<vector<int>> rings(size_t nv, const vector<T3>& t) {
  vector<vector<int>> r(nv);
  for (auto& q : t) for (int k = 0; k < 3; k++) r[q[k]].push_back(q[(k + 1) % 3]), r[q[k]].push_back(q[(k + 2) % 3]);
  for (auto& v : r) sort(v.begin(), v.end()), v.erase(unique(v.begin(), v.end()), v.end());
  return r;
}
static vector<vector<int>> vtris(size_t nv, const vector<T3>& t) { vector<vector<int>> r(nv); for (size_t i = 0; i < t.size(); i++) for (int k : t[i]) r[k].push_back((int)i); return r; }
static uint64_t ek(int a, int b) { if (a > b) swap(a, b); return ((uint64_t)a << 32) | (uint32_t)b; }

static V closestOnTri(V p, V a, V b, V c, D* bc) {
  V ab = b - a, ac = c - a, ap = p - a; D d1 = dot(ab, ap), d2 = dot(ac, ap);
  auto R = [&](D u, D v, D w) { bc[0] = u, bc[1] = v, bc[2] = w; return a * u + b * v + c * w; };
  if (d1 <= 0 && d2 <= 0) return R(1, 0, 0);
  V bp = p - b; D d3 = dot(ab, bp), d4 = dot(ac, bp); if (d3 >= 0 && d4 <= d3) return R(0, 1, 0);
  D vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) { D v = d1 / (d1 - d3); return R(1 - v, v, 0); }
  V cp = p - c; D d5 = dot(ab, cp), d6 = dot(ac, cp); if (d6 >= 0 && d5 <= d6) return R(0, 0, 1);
  D vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) { D w = d2 / (d2 - d6); return R(1 - w, 0, w); }
  D va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { D w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); return R(0, 1 - w, w); }
  D dn = 1 / (va + vb + vc); return R(1 - vb * dn - vc * dn, vb * dn, vc * dn);
}
// いちばん近い面をさがす格子
struct Grid {
  const vector<V>* p; const vector<T3>* t; D c; V lo; int nx, ny, nz; vector<vector<int>> cell;
  Grid(const vector<V>& P, const vector<T3>& T, D cs) : p(&P), t(&T), c(cs) {
    V hi{-1e9, -1e9, -1e9}; lo = {1e9, 1e9, 1e9};
    for (auto& v : P) lo = {min(lo.x, v.x), min(lo.y, v.y), min(lo.z, v.z)}, hi = {max(hi.x, v.x), max(hi.y, v.y), max(hi.z, v.z)};
    lo -= V{c, c, c}; nx = (int)((hi.x - lo.x) / c) + 3, ny = (int)((hi.y - lo.y) / c) + 3, nz = (int)((hi.z - lo.z) / c) + 3; cell.resize((size_t)nx * ny * nz);
    for (size_t i = 0; i < T.size(); i++) {
      V a = P[T[i][0]], b = P[T[i][1]], d = P[T[i][2]]; int x0, y0, z0, x1, y1, z1;
      ix({min({a.x, b.x, d.x}), min({a.y, b.y, d.y}), min({a.z, b.z, d.z})}, x0, y0, z0), ix({max({a.x, b.x, d.x}), max({a.y, b.y, d.y}), max({a.z, b.z, d.z})}, x1, y1, z1);
      for (int x = x0; x <= x1; x++) for (int y = y0; y <= y1; y++) for (int z = z0; z <= z1; z++) cell[id(x, y, z)].push_back((int)i);
    }
  }
  void ix(V q, int& x, int& y, int& z) const { x = (int)clampd((q.x - lo.x) / c, 0, nx - 1), y = (int)clampd((q.y - lo.y) / c, 0, ny - 1), z = (int)clampd((q.z - lo.z) / c, 0, nz - 1); }
  size_t id(int x, int y, int z) const { return ((size_t)x * ny + y) * nz + z; }
  struct Hit { int t = -1; V p; D d = 1e18; D b[3]; };
  Hit near(V q, const function<bool(int)>& ok = nullptr) const {
    Hit h; int x, y, z; ix(q, x, y, z);
    for (int r = 0; r < max({nx, ny, nz}); r++) {
      if (h.t >= 0 && sqrt(h.d) <= (r - 1) * c) break;
      for (int i = max(0, x - r); i <= min(nx - 1, x + r); i++) for (int j = max(0, y - r); j <= min(ny - 1, y + r); j++) for (int k = max(0, z - r); k <= min(nz - 1, z + r); k++) {
        if (max({abs(i - x), abs(j - y), abs(k - z)}) != r) continue;
        for (int f : cell[id(i, j, k)]) { if (ok && !ok(f)) continue; D b[3]; V c0 = closestOnTri(q, (*p)[(*t)[f][0]], (*p)[(*t)[f][1]], (*p)[(*t)[f][2]], b); D d = dot(q - c0, q - c0); if (d < h.d) h.d = d, h.t = f, h.p = c0, memcpy(h.b, b, sizeof b); }
      }
    }
    return h;
  }
};

// ---- こまかい体(曲がった面で4つに割った物)----
static Mesh F; // もとの姿勢
static vector<vector<float>> FW; // 骨の重み(こすってなめらかにした物。布が使う)
static vector<vector<float>> FW0; // もとの重み
static vector<V> FN;
static vector<vector<int>> FR, FT;
static vector<vector<V>> FP; // 姿勢ごとの体(なめらかに直した物)
static vector<vector<V>> FPN;
static D SC = 1;

static vector<V> lbs(const vector<V>& p, const vector<vector<float>>& w, const vector<M4>& m) {
  vector<V> o(p.size());
#pragma omp parallel for
  for (size_t i = 0; i < p.size(); i++) { V q; for (int b = 0; b < NB; b++) if (w[i][b] > 0) q += m[b].at(p[i]) * w[i][b]; o[i] = q; }
  return o;
}
static vector<V> smoothP(vector<V> p, const vector<vector<int>>& r, int n, const vector<D>* lam = nullptr) {
  vector<V> q(p.size());
  for (int k = 0; k < n; k++) {
#pragma omp parallel for
    for (size_t i = 0; i < p.size(); i++) { V s; for (int j : r[i]) s += p[j]; s = r[i].empty() ? p[i] : s * (1.0 / r[i].size()); q[i] = mix(p[i], s, lam ? (*lam)[i] : 0.7); }
    swap(p, q);
  }
  return p;
}
static void frame(const vector<V>& p, const vector<V>& n, const vector<vector<int>>& r, size_t i, V& a, V& b, V& c) { c = n[i]; V e = p[r[i][0]] - p[i]; a = unit(e - c * dot(e, c)), b = cross(c, a); }

static void buildBody() {
  // 同じ場所の点を1つに
  map<array<int, 3>, int> key; vector<int> id(NV); vector<V> P, N; vector<int> src;
  for (int i = 0; i < NV; i++) { array<int, 3> k{(int)lround(bP[i].x * 500), (int)lround(bP[i].y * 500), (int)lround(bP[i].z * 500)}; auto it = key.find(k); if (it == key.end()) key[k] = id[i] = (int)P.size(), P.push_back(bP[i]), N.push_back(bN[i]), src.push_back(i); else id[i] = it->second, N[id[i]] += bN[i]; }
  for (auto& n : N) n = unit(n);
  const int n = 4; map<array<int, 3>, int> ep; vector<int> cv(P.size(), -1);
  auto weight = [&](int a, int b, int c, D u, D v, D w) { vector<float> o(NB, 0.f); int q[3] = {src[a], src[b], src[c]}; D k[3] = {u, v, w}; for (int i = 0; i < 3; i++) for (int j = 0; j < 4; j++) o[bJ[q[i]][j]] += (float)(k[i] * bW[q[i]][j]); return o; };
  for (auto& q : bT) {
    int a = id[q[0]], b = id[q[1]], c = id[q[2]]; if (a == b || b == c || a == c) continue;
    if (q[3] && max({P[a].z, P[b].z, P[c].z}) > 158) continue; // 顔は使わない
    V A = P[a], B = P[b], C = P[c], na = N[a], nb = N[b], nc = N[c];
    auto cp = [](V p, V q, V n) { return (p * 2 + q - n * dot(q - p, n)) * (1 / 3.0); };
    V b210 = cp(A, B, na), b120 = cp(B, A, nb), b021 = cp(B, C, nb), b012 = cp(C, B, nc), b102 = cp(C, A, nc), b201 = cp(A, C, na), E = (b210 + b120 + b021 + b012 + b102 + b201) * (1 / 6.0), b111 = E + (E - (A + B + C) * (1 / 3.0)) * 0.5;
    int g[n + 1][n + 1];
    for (int i = 0; i <= n; i++) for (int j = 0; i + j <= n; j++) {
      int k = n - i - j; D u = (D)i / n, v = (D)j / n, w = (D)k / n; int* slot = nullptr; int tmp = -1;
      if (i == n) slot = &cv[a]; else if (j == n) slot = &cv[b]; else if (k == n) slot = &cv[c];
      else if (!k || !i || !j) { int s = !k ? a : !i ? b : a, e = !k ? b : c, at = !k ? j : !i ? k : k; if (s > e) swap(s, e), at = n - at; auto r = ep.insert({{s, e, at}, -1}); slot = &r.first->second; } else slot = &tmp;
      if (*slot < 0) { *slot = (int)F.p.size(); F.p.push_back(A * (u * u * u) + B * (v * v * v) + C * (w * w * w) + b210 * (3 * u * u * v) + b120 * (3 * u * v * v) + b021 * (3 * v * v * w) + b012 * (3 * v * w * w) + b102 * (3 * u * w * w) + b201 * (3 * u * u * w) + b111 * (6 * u * v * w)); FW0.push_back(weight(a, b, c, u, v, w)); }
      g[i][j] = *slot;
    }
    for (int i = 0; i < n; i++) for (int j = 0; i + j < n; j++) { F.t.push_back({g[i][j], g[i + 1][j], g[i][j + 1]}); if (i + j < n - 1) F.t.push_back({g[i + 1][j], g[i + 1][j + 1], g[i][j + 1]}); }
  }
  // 向き: (i+1, j) は A 側なので、面の表裏をもとの三角形に合わせる
  { V a = F.p[F.t[0][0]]; (void)a; D s = 0; vector<V> nn = normals(F.p, F.t); for (size_t i = 0; i < P.size(); i++) if (cv[i] >= 0) s += dot(nn[cv[i]], N[i]); if (s < 0) for (auto& t : F.t) swap(t[1], t[2]); }
  FN = normals(F.p, F.t), FR = rings(F.p.size(), F.t), FT = vtris(F.p.size(), F.t);
  FW = FW0;
  for (int k = 0; k < 10; k++) { auto q = FW;
#pragma omp parallel for
    for (size_t i = 0; i < FW.size(); i++) for (int b = 0; b < NB; b++) { float s = 0; for (int j : FR[i]) s += q[j][b]; FW[i][b] = 0.4f * q[i][b] + 0.6f * s / max<size_t>(1, FR[i].size()); } }
  fprintf(stderr, "body: %zu points %zu faces\n", F.p.size(), F.t.size());
}
// 骨で曲げた体の、関節のつぶれ・かどを、なめらかに直す(形の細かい所は残す)
static void poseBody() {
  const int N = 60; int pv = bi("Pelvis"); { const D* e = pose[0][pv].e; V a{e[0], e[1], e[2]}, b{e[4], e[5], e[6]}, c{e[8], e[9], e[10]}; SC = cbrt(fabs(dot(a, cross(b, c)))); }
  for (auto& ps : pose) for (auto& m : ps) { for (int i = 0; i < 16; i++) if (i % 4 != 3) m.e[i] /= SC; }
  vector<D> lam(F.p.size()); int th[2] = {bi("L_Thigh"), bi("R_Thigh")};
  int ua[2] = {bi("L_UpperArm"), bi("R_UpperArm")};
  for (size_t i = 0; i < F.p.size(); i++) { D z = F.p[i].z, w = FW[i][th[0]] + FW[i][th[1]] + FW[i][pv], a = FW[i][ua[0]] + FW[i][ua[1]], arm = a; for (const char* n : {"L_Forearm", "R_Forearm", "L_Hand", "R_Hand"}) arm += FW[i][bi(n)];
    bool isArm = arm > 0.5; D hip = sst(0.3, 0.8, w) * sst(63, 74, z), sh = isArm ? sst(0.55, 0.95, a) * sst(15, 6, len(F.p[i] - bone[ua[F.p[i].x > 0 ? 0 : 1]]) - 2) : sst(15, 6, len(F.p[i] - bone[ua[F.p[i].x > 0 ? 0 : 1]]) - 2);
    lam[i] = isArm ? max(0.25 * sst(56, 44, len(F.p[i] - bone[ua[F.p[i].x > 0 ? 0 : 1]])), 0.85 * sh) : z > 148 ? 0 : max({0.35 * sst(66, 76, z), 0.85 * hip, 0.85 * sh}); }
  vector<V> S0 = smoothP(F.p, FR, N, &lam), n0 = normals(S0, F.t); vector<V> d(F.p.size());
  for (size_t i = 0; i < F.p.size(); i++) { V a, b, c; frame(S0, n0, FR, i, a, b, c); V e = F.p[i] - S0[i]; d[i] = {dot(e, a), dot(e, b), dot(e, c)}; }
  for (auto& ps : pose) {
    vector<V> p = lbs(F.p, FW0, ps), S = smoothP(p, FR, N, &lam), n = normals(S, F.t);
    for (size_t i = 0; i < p.size(); i++) { V a, b, c; frame(S, n, FR, i, a, b, c); p[i] = S[i] + a * d[i].x + b * d[i].y + c * d[i].z; }
    FP.push_back(p), FPN.push_back(normals(p, F.t));
  }
  fprintf(stderr, "poses: %zu scale %.5f\n", FP.size(), SC);
}

// ---- 型紙を切る・同じ大きさの三角形に張り直す ----
static Mesh clip(const Mesh& m, const vector<D>& f0) {
  vector<D> f = f0; for (auto& v : f) if (fabs(v) < 0.02) v = 0.02;
  Mesh o; vector<int> id(m.p.size(), -1); unordered_map<uint64_t, int> cut;
  auto vtx = [&](int i) { if (id[i] < 0) id[i] = (int)o.p.size(), o.p.push_back(m.p[i]); return id[i]; };
  auto mid = [&](int a, int b) { auto k = ek(a, b); auto it = cut.find(k); if (it != cut.end()) return it->second; D t = f[a] / (f[a] - f[b]); int r = (int)o.p.size(); o.p.push_back(mix(m.p[a], m.p[b], t)); return cut[k] = r; };
  for (auto& q : m.t) {
    vector<int> g; for (int k = 0; k < 3; k++) { int a = q[k], b = q[(k + 1) % 3]; if (f[a] > 0) g.push_back(vtx(a)); if ((f[a] > 0) != (f[b] > 0)) g.push_back(mid(a, b)); }
    for (size_t k = 2; k < g.size(); k++) o.t.push_back({g[0], g[k - 1], g[k]});
  }
  return o;
}
static vector<char> border(const Mesh& m) { unordered_map<uint64_t, int> c; for (auto& q : m.t) for (int k = 0; k < 3; k++) c[ek(q[k], q[(k + 1) % 3])]++; vector<char> b(m.p.size(), 0); for (auto& [k, n] : c) if (n == 1) b[k >> 32] = b[(uint32_t)k] = 1; return b; }
static Mesh compact(const Mesh& m) { Mesh o; vector<int> id(m.p.size(), -1); for (auto q : m.t) { for (int& k : q) { if (id[k] < 0) id[k] = (int)o.p.size(), o.p.push_back(m.p[k]); k = id[k]; } o.t.push_back(q); } return o; }
static void remesh(Mesh& m, D L, const Grid* ref, int iters = 10) {
  const D hi = L * 4 / 3, lo = L * 0.8;
  for (int it = 0; it < iters; it++) {
    for (int rep = 0; rep < 6; rep++) { // 長い辺を割る
      unordered_map<uint64_t, int> md; for (auto& q : m.t) for (int k = 0; k < 3; k++) { int a = q[k], b = q[(k + 1) % 3]; auto e = ek(a, b); if (!md.count(e) && len(m.p[a] - m.p[b]) > hi) md[e] = (int)m.p.size(), m.p.push_back((m.p[a] + m.p[b]) * 0.5); }
      if (md.empty()) break;
      vector<T3> o; for (auto& q : m.t) { int h[3], n = 0; for (int k = 0; k < 3; k++) { auto f = md.find(ek(q[k], q[(k + 1) % 3])); h[k] = f == md.end() ? -1 : f->second; n += h[k] >= 0; }
        if (!n) o.push_back(q);
        else if (n == 3) o.push_back({q[0], h[0], h[2]}), o.push_back({h[0], q[1], h[1]}), o.push_back({h[2], h[1], q[2]}), o.push_back({h[0], h[1], h[2]});
        else if (n == 1) { int k = h[0] >= 0 ? 0 : h[1] >= 0 ? 1 : 2; o.push_back({q[k], h[k], q[(k + 2) % 3]}), o.push_back({h[k], q[(k + 1) % 3], q[(k + 2) % 3]}); }
        else { int k = h[0] < 0 ? 0 : h[1] < 0 ? 1 : 2, a = q[k], b = q[(k + 1) % 3], c = q[(k + 2) % 3], e = h[(k + 1) % 3], g = h[(k + 2) % 3]; o.push_back({c, g, e}); if (len(m.p[a] - m.p[e]) < len(m.p[b] - m.p[g])) o.push_back({a, b, e}), o.push_back({a, e, g}); else o.push_back({a, b, g}), o.push_back({b, e, g}); } }
      m.t = o;
    }
    for (int rep = 0; rep < 4; rep++) { // 短い辺をつぶす
      auto R = vtris(m.p.size(), m.t); auto B = border(m); vector<char> lock(m.p.size(), 0), dead(m.t.size(), 0); unordered_map<uint64_t, int> cnt; for (auto& q : m.t) for (int k = 0; k < 3; k++) cnt[ek(q[k], q[(k + 1) % 3])]++;
      vector<pair<D, uint64_t>> E; for (auto& [k, c] : cnt) { D l = len(m.p[k >> 32] - m.p[(uint32_t)k]); if (l < lo) E.push_back({l, k}); } sort(E.begin(), E.end()); int done = 0;
      for (auto& [l, k] : E) {
        int a = (int)(k >> 32), b = (int)(uint32_t)k; if (lock[a] || lock[b]) continue; bool be = cnt[k] == 1; if (B[a] && B[b] && !be) continue;
        if (B[b] && !B[a]) swap(a, b); V to = (B[a] && !B[b]) ? m.p[a] : (m.p[a] + m.p[b]) * 0.5;
        vector<int> na, nb; for (int f : R[a]) for (int v : m.t[f]) if (v != a) na.push_back(v); for (int f : R[b]) for (int v : m.t[f]) if (v != b) nb.push_back(v);
        auto un = [](vector<int>& v) { sort(v.begin(), v.end()), v.erase(unique(v.begin(), v.end()), v.end()); }; un(na), un(nb); vector<int> co; set_intersection(na.begin(), na.end(), nb.begin(), nb.end(), back_inserter(co)); if ((int)co.size() != (be ? 1 : 2)) continue;
        bool ok = true; for (int s = 0; s < 2 && ok; s++) for (int f : R[s ? b : a]) { auto q = m.t[f]; bool ha = false, hb = false; for (int v : q) ha |= v == a, hb |= v == b; if (ha && hb) continue; V p0[3], p1[3]; for (int i = 0; i < 3; i++) p0[i] = m.p[q[i]], p1[i] = (q[i] == a || q[i] == b) ? to : p0[i]; V n0 = unit(cross(p0[1] - p0[0], p0[2] - p0[0])), n1 = cross(p1[1] - p1[0], p1[2] - p1[0]); D ar = len(n1); if (dot(n0, unit(n1)) < 0.5 || ar < 1e-4) { ok = false; break; } for (int i = 0; i < 3; i++) if (len(p1[i] - p1[(i + 1) % 3]) > hi * 1.15) { ok = false; break; } }
        if (!ok) continue;
        for (int v : na) lock[v] = 1; for (int v : nb) lock[v] = 1; lock[a] = lock[b] = 1; m.p[a] = to;
        for (int f : R[b]) { bool ha = false; for (int v : m.t[f]) ha |= v == a; if (ha) dead[f] = 1; else for (int& v : m.t[f]) if (v == b) v = a; } done++;
      }
      vector<T3> o; for (size_t i = 0; i < m.t.size(); i++) if (!dead[i]) o.push_back(m.t[i]); m.t = o; m = compact(m); if (!done) break;
    }
    for (int rep = 0; rep < 3; rep++) { // 辺を入れかえて、よい形の三角形に
      unordered_map<uint64_t, array<int, 2>> et; for (size_t i = 0; i < m.t.size(); i++) for (int k = 0; k < 3; k++) { auto r = et.insert({ek(m.t[i][k], m.t[i][(k + 1) % 3]), {(int)i, -1}}); if (!r.second) r.first->second[1] = (int)i; }
      vector<char> lk(m.t.size(), 0); int n = 0;
      for (auto& [k, f] : et) { if (f[1] < 0 || lk[f[0]] || lk[f[1]]) continue; int a = (int)(k >> 32), b = (int)(uint32_t)k; auto &q = m.t[f[0]], &r = m.t[f[1]]; int i = 0; while (q[i] == a || q[i] == b) i++; int j = 0; while (r[j] == a || r[j] == b) j++; int c = q[i], d = r[j]; if (c == d || et.count(ek(c, d))) continue;
        auto ang = [&](int o, int s, int e) { V u = unit(m.p[s] - m.p[o]), v = unit(m.p[e] - m.p[o]); return acos(clampd(dot(u, v), -1, 1)); }; if (ang(c, a, b) + ang(d, a, b) < 3.16) continue;
        int u = q[(i + 1) % 3], v = q[(i + 2) % 3]; V n0 = unit(cross(m.p[u] - m.p[c], m.p[v] - m.p[c])), n1 = unit(cross(m.p[u] - m.p[c], m.p[d] - m.p[c])), n2 = unit(cross(m.p[d] - m.p[c], m.p[v] - m.p[c])); if (dot(n0, n1) < 0.6 || dot(n0, n2) < 0.6) continue;
        q = {c, u, d}, r = {c, d, v}; lk[f[0]] = lk[f[1]] = 1; n++; }
      if (!n) break;
    }
    auto B = border(m); auto N = normals(m.p, m.t); auto R = rings(m.p.size(), m.t); vector<V> q = m.p;
#pragma omp parallel for schedule(dynamic, 64)
    for (size_t i = 0; i < m.p.size(); i++) { if (B[i] || R[i].empty()) continue; V s; for (int j : R[i]) s += m.p[j]; V d = s * (1.0 / R[i].size()) - m.p[i]; q[i] = m.p[i] + (d - N[i] * dot(d, N[i])) * 0.6; if (ref) q[i] = ref->near(q[i]).p; }
    m.p = q;
  }
}

// ---- 布 ----
struct Cloth {
  string name; Mesh m; // m.p = 型紙(もとの姿勢)
  vector<vector<float>> w; vector<D> h, slackU, slackV, grip; vector<V> q0; // q0: 絵を置くための、もとの姿勢での場所
  vector<int> part; vector<D> edge, ao, str; vector<V> A, B, t0; // A・B: 2つの姿勢の形(もとの姿勢に戻した物)
  vector<V> xa, xb; // こぐ姿勢のままの形(かげの計算用)
  vector<int> cv; int easeIt = 0; D easeLim = 0;
};
static vector<D> edgeDist(const Mesh& m) { auto B = border(m); vector<V> b; unordered_map<uint64_t, int> c; for (auto& q : m.t) for (int k = 0; k < 3; k++) c[ek(q[k], q[(k + 1) % 3])]++; vector<pair<V, V>> s; for (auto& [k, n] : c) if (n == 1) s.push_back({m.p[k >> 32], m.p[(uint32_t)k]}); vector<D> o(m.p.size(), 99);
#pragma omp parallel for
  for (size_t i = 0; i < m.p.size(); i++) for (auto& [a, d] : s) { V e = d - a; D t = clampd(dot(m.p[i] - a, e) / max(1e-9, dot(e, e)), 0, 1); o[i] = min(o[i], len(m.p[i] - a - e * t)); } return o; }
static void weightsFromBody(Cloth& c, const Grid& g, const function<bool(int)>& ok = nullptr) {
  c.w.assign(c.m.p.size(), {}); c.cv.assign(c.m.p.size(), 0);
#pragma omp parallel for schedule(dynamic, 64)
  for (size_t i = 0; i < c.m.p.size(); i++) { auto h = g.near(c.m.p[i], ok); vector<float> w(NB, 0.f); int best = 0; for (int k = 0; k < 3; k++) { int v = F.t[h.t][k]; if (h.b[k] > h.b[best]) best = k; for (int b = 0; b < NB; b++) w[b] += (float)h.b[k] * FW[v][b]; } c.w[i] = w, c.cv[i] = F.t[h.t][best]; }
}
struct Con { int a, b; D l; };
// 体(なめらかに直した面)からの距離。いちばん近い点を、面の上をたどってさがす(手と胴のように、別の所へ飛ばない)
static D bodyDist(V x, int& v, const vector<V>& P, const vector<V>& N, V* n, V* at = nullptr) {
  for (int k = 0; k < 40; k++) { int b = v; D d = dot(x - P[v], x - P[v]); for (int j : FR[v]) { D e = dot(x - P[j], x - P[j]); if (e < d) d = e, b = j; } if (b == v) break; v = b; }
  D bd = 1e18; V bp, bn; for (int f : FT[v]) { D b[3]; auto& t = F.t[f]; V c = closestOnTri(x, P[t[0]], P[t[1]], P[t[2]], b); D d = dot(x - c, x - c); if (d < bd) bd = d, bp = c, bn = N[t[0]] * b[0] + N[t[1]] * b[1] + N[t[2]] * b[2]; }
  *n = unit(bn); if (at) *at = bp; return dot(x - bp, *n);
}
struct Sim {
  Cloth& c; vector<V> x, px, v; vector<Con> st, bd; vector<D> im; vector<V> tgt; D stiff = 1, comp = 0.25, bend = 0.05; V grav{0, -981, 0}; D mu = 0.35; function<D(size_t)> extraH;
  mt19937 rng{7};
  Sim(Cloth& C) : c(C) {
    unordered_map<uint64_t, array<int, 2>> et; for (auto& q : c.m.t) for (int k = 0; k < 3; k++) { auto r = et.insert({ek(q[k], q[(k + 1) % 3]), {q[(k + 2) % 3], -1}}); if (!r.second) r.first->second[1] = q[(k + 2) % 3]; }
    auto L = [&](int a, int b) { V e = c.m.p[a] - c.m.p[b]; D l = len(e); V q = (c.m.p[a] + c.m.p[b]) * 0.5; (void)q; D along = fabs(dot(unit(e), axis(a))); D su = (c.slackU[a] + c.slackU[b]) / 2, sv = (c.slackV[a] + c.slackV[b]) / 2; return l * sqrt(su * su * (1 - along * along) + sv * sv * along * along); };
    for (auto& [k, o] : et) { int a = (int)(k >> 32), b = (int)(uint32_t)k; st.push_back({a, b, L(a, b)}); if (o[1] >= 0) bd.push_back({o[0], o[1], L(o[0], o[1])}); }
    shuffle(st.begin(), st.end(), rng), shuffle(bd.begin(), bd.end(), rng); im.assign(c.m.p.size(), 1);
  }
  function<V(int)> axisF; V axis(int i) { return axisF ? axisF(i) : V{0, 0, 1}; }
  void start(const vector<M4>& ps) { x = lbs(c.m.p, c.w, ps); v.assign(x.size(), {}); uniform_real_distribution<D> u(-0.03, 0.03); for (auto& p : x) p += V{u(rng), u(rng), u(rng)}; }
  // P0→P1: 体の動き、T0→T1: 布の目安の場所(骨で曲げた型紙)
  void run(const vector<V>& P0, const vector<V>& P1, const vector<V>& T0, const vector<V>& T1, int frames, int sub = 8) {
    const D dt = 1.0 / 60 / sub; vector<V> P = P0, N = normals(P, F.t), PP = P;
    for (int f = 0; f < frames; f++) {
      bool mv = &P0 != &P1; if (mv) { D t = (D)(f + 1) / frames; PP = P;
#pragma omp parallel for
        for (size_t i = 0; i < P.size(); i++) P[i] = mix(P0[i], P1[i], t); N = normals(P, F.t); } else PP = P;
      D tf = mv ? (D)(f + 1) / frames : 1;
      for (int s = 0; s < sub; s++) {
        px = x; for (size_t i = 0; i < x.size(); i++) { v[i] = v[i] * 0.985 + grav * dt; x[i] += v[i] * dt; }
        for (int it = 0; it < 2; it++) {
          for (auto& e : st) { V d = x[e.a] - x[e.b]; D l = len(d); if (l < 1e-9) continue; D k = (l > e.l ? stiff : comp) * (l - e.l) / l * 0.5; d = d * k; x[e.a] -= d, x[e.b] += d; }
          for (auto& e : bd) { V d = x[e.a] - x[e.b]; D l = len(d); if (l < 1e-9 || l > e.l) continue; D k = bend * (l - e.l) / l * 0.5; d = d * k; x[e.a] -= d, x[e.b] += d; }
        }
#pragma omp parallel for schedule(static, 512)
        for (size_t i = 0; i < x.size(); i++) {
          V tg = mix(T0[i], T1[i], tf); x[i] += (tg - x[i]) * c.grip[i];
          V n; D sd = bodyDist(x[i], c.cv[i], P, N, &n), h = c.h[i] + (extraH ? extraH(i) : 0), pen = h - sd;
          if (pen > 0) { x[i] += n * pen; V bm = mv && s == 0 ? P[c.cv[i]] - PP[c.cv[i]] : V{}; V dx = x[i] - px[i] - bm; V dtg = dx - n * dot(dx, n); D l = len(dtg), mx = mu * pen * 6 + 0.002; x[i] -= dtg * (l < mx ? 1 : mx / l); }
        }
        for (size_t i = 0; i < x.size(); i++) v[i] = (x[i] - px[i]) * (1 / dt);
      }
    }
  }
};
static vector<V> toRest(const vector<V>& x, const vector<vector<float>>& w, const vector<M4>& ps) {
  vector<V> o(x.size());
#pragma omp parallel for
  for (size_t i = 0; i < x.size(); i++) { M4 m{}; for (int b = 0; b < NB; b++) if (w[i][b] > 0) for (int k = 0; k < 16; k++) m.e[k] += w[i][b] * ps[b].e[k]; o[i] = affInv(m).at(x[i]); }
  return o;
}
// 骨は4つまで。足して1に
static void top4(vector<vector<float>>& w) { for (auto& q : w) { vector<int> id(NB); iota(id.begin(), id.end(), 0); partial_sort(id.begin(), id.begin() + 4, id.end(), [&](int a, int b) { return q[a] > q[b]; }); vector<float> o(NB, 0.f); D s = 0; for (int k = 0; k < 4; k++) s += q[id[k]]; int used = 255; for (int k = 3; k >= 0; k--) { int v = k ? (int)lround(q[id[k]] / s * 255) : used; if (k) used -= v; o[id[k]] = v / 255.f; } q = o; } }

static vector<Cloth> out;
#include "wear_parts.inl"

int main(int ac, char** av) {
  if (ac < 3) return 1;
  FILE* f = fopen(av[1], "rb"); if (!f) return 1; int h[4]; if (fread(h, 4, 4, f) != 4) return 1; NV = h[0], NT = h[1], NB = h[2], NP = h[3];
  auto rf = [&](size_t n) { vector<float> v(n); if (fread(v.data(), 4, n, f) != n) exit(1); return v; }; auto ri = [&](size_t n) { vector<int> v(n); if (fread(v.data(), 4, n, f) != n) exit(1); return v; };
  { auto p = rf(NV * 3), n = rf(NV * 3); rf(NV * 2); auto j = ri(NV * 4); auto w = rf(NV * 4); auto t = ri(NT * 4); for (int i = 0; i < NV; i++) bP.push_back({p[i * 3], p[i * 3 + 1], p[i * 3 + 2]}), bN.push_back({n[i * 3], n[i * 3 + 1], n[i * 3 + 2]}), bJ.push_back({j[i * 4], j[i * 4 + 1], j[i * 4 + 2], j[i * 4 + 3]}), bW.push_back({w[i * 4], w[i * 4 + 1], w[i * 4 + 2], w[i * 4 + 3]}); for (int i = 0; i < NT; i++) bT.push_back({t[i * 4], t[i * 4 + 1], t[i * 4 + 2], t[i * 4 + 3]});
    vector<char> nm(NB * 32); if (fread(nm.data(), 1, nm.size(), f) != nm.size()) return 1; for (int i = 0; i < NB; i++) bName.push_back(nm.data() + i * 32); auto b = rf(NB * 3); for (int i = 0; i < NB; i++) bone.push_back({b[i * 3], b[i * 3 + 1], b[i * 3 + 2]}); auto m = rf((size_t)NP * NB * 16); for (int k = 0; k < NP; k++) { pose.emplace_back(NB); for (int i = 0; i < NB; i++) for (int q = 0; q < 16; q++) pose[k][i].e[q] = m[((size_t)k * NB + i) * 16 + q]; } }
  fclose(f);
  buildBody(), poseBody(), makeAll(), save(av[2]);
}
