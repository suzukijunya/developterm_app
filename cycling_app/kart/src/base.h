// 数の道具(ベクトル・行列・乱数・なめらかな補間)。座標は three.js と同じ(y が上)。
// 向き yaw: 前 = (sin yaw, 0, cos yaw)、右 = (-cos yaw, 0, sin yaw)
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <vector>

typedef float F;
const F PI = 3.14159265f, TAU = 6.28318531f;

struct V3 {
  F x = 0, y = 0, z = 0;
  V3() {}
  V3(F a, F b, F c) : x(a), y(b), z(c) {}
};
inline V3 operator+(V3 a, V3 b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
inline V3 operator-(V3 a, V3 b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
inline V3 operator-(V3 a) { return {-a.x, -a.y, -a.z}; }
inline V3 operator*(V3 a, F k) { return {a.x * k, a.y * k, a.z * k}; }
inline V3 operator*(F k, V3 a) { return a * k; }
inline V3& operator+=(V3& a, V3 b) { a.x += b.x, a.y += b.y, a.z += b.z; return a; }
inline V3& operator-=(V3& a, V3 b) { a.x -= b.x, a.y -= b.y, a.z -= b.z; return a; }
inline V3& operator*=(V3& a, F k) { a.x *= k, a.y *= k, a.z *= k; return a; }
inline F dot(V3 a, V3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline V3 cross(V3 a, V3 b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
inline F len(V3 a) { return std::sqrt(dot(a, a)); }
inline F len2(V3 a) { return dot(a, a); }
inline V3 norm(V3 a) { F l = len(a); return l > 1e-8f ? a * (1 / l) : V3(0, 1, 0); }
inline V3 mul(V3 a, V3 b) { return {a.x * b.x, a.y * b.y, a.z * b.z}; }
inline F clampf(F v, F a, F b) { return v < a ? a : v > b ? b : v; }
inline F sat(F v) { return clampf(v, 0, 1); }
inline F mix(F a, F b, F t) { return a + (b - a) * t; }
inline V3 mix(V3 a, V3 b, F t) { return a + (b - a) * t; }
inline F smooth(F a, F b, F x) { F t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); }
inline F approach(F v, F to, F step) { return v < to ? std::min(to, v + step) : std::max(to, v - step); }
inline F damp(F v, F to, F rate, F dt) { return to + (v - to) * std::exp(-rate * dt); }
inline V3 damp(V3 v, V3 to, F rate, F dt) { return to + (v - to) * std::exp(-rate * dt); }
inline F wrapA(F a) {
  a = std::fmod(a + PI, TAU);
  return (a < 0 ? a + TAU : a) - PI;
}
inline F dampA(F v, F to, F rate, F dt) { return v + wrapA(to - v) * (1 - std::exp(-rate * dt)); }
inline F sgn(F v) { return v > 0 ? 1.f : v < 0 ? -1.f : 0.f; }
inline V3 fwdOf(F yaw) { return {std::sin(yaw), 0, std::cos(yaw)}; }
inline V3 rightOf(F yaw) { return {-std::cos(yaw), 0, std::sin(yaw)}; }

struct Rng {
  uint32_t s = 1;
  explicit Rng(uint32_t a = 1) : s(a * 2654435761u + 12345u) {}
  uint32_t u() { s ^= s << 13, s ^= s >> 17, s ^= s << 5; return s; }
  F f() { return (u() & 0xffffff) / 16777216.f; }
  F r(F a, F b) { return a + (b - a) * f(); }
  int i(int n) { return n > 0 ? (int)(u() % (uint32_t)n) : 0; }
};

inline uint32_t hash2(int x, int y) {
  uint32_t h = (uint32_t)x * 374761393u + (uint32_t)y * 668265263u;
  h = (h ^ (h >> 13)) * 1274126177u;
  return h ^ (h >> 16);
}
inline F hashf(int x, int y) { return (hash2(x, y) & 0xffffff) / 16777216.f; }
// なめらかな乱れ(-1〜1)
inline F noise2(F x, F y) {
  int xi = (int)std::floor(x), yi = (int)std::floor(y);
  F fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  return mix(mix(hashf(xi, yi), hashf(xi + 1, yi), u), mix(hashf(xi, yi + 1), hashf(xi + 1, yi + 1), u), v) * 2 - 1;
}
inline F fbm(F x, F y, int o = 4) {
  F s = 0, a = 0.5f;
  for (int i = 0; i < o; i++) s += a * noise2(x, y), x = x * 2.03f + 17.1f, y = y * 2.03f + 9.7f, a *= 0.5f;
  return s;
}

// 4×3 の行列(列ごと。WebGL の mat4 と同じ並びで書き出せる)
struct M4 {
  V3 x{1, 0, 0}, y{0, 1, 0}, z{0, 0, 1}, p;
  V3 pt(V3 a) const { return x * a.x + y * a.y + z * a.z + p; }
  V3 dir(V3 a) const { return x * a.x + y * a.y + z * a.z; }
  void put(F* o) const {
    o[0] = x.x, o[1] = x.y, o[2] = x.z, o[3] = 0, o[4] = y.x, o[5] = y.y, o[6] = y.z, o[7] = 0;
    o[8] = z.x, o[9] = z.y, o[10] = z.z, o[11] = 0, o[12] = p.x, o[13] = p.y, o[14] = p.z, o[15] = 1;
  }
};
inline M4 operator*(const M4& a, const M4& b) {
  M4 r;
  r.x = a.dir(b.x), r.y = a.dir(b.y), r.z = a.dir(b.z), r.p = a.pt(b.p);
  return r;
}
inline M4 mT(V3 p) { M4 m; m.p = p; return m; }
inline M4 mS(F a, F b, F c) { M4 m; m.x.x = a, m.y.y = b, m.z.z = c; return m; }
inline M4 mRX(F a) { M4 m; F c = std::cos(a), s = std::sin(a); m.y = {0, c, s}, m.z = {0, -s, c}; return m; }
inline M4 mRY(F a) { M4 m; F c = std::cos(a), s = std::sin(a); m.x = {c, 0, -s}, m.z = {s, 0, c}; return m; }
inline M4 mRZ(F a) { M4 m; F c = std::cos(a), s = std::sin(a); m.x = {c, s, 0}, m.y = {-s, c, 0}; return m; }
// 回転と移動だけの行列の逆
inline M4 mInv(const M4& a) {
  M4 r;
  r.x = {a.x.x, a.y.x, a.z.x}, r.y = {a.x.y, a.y.y, a.z.y}, r.z = {a.x.z, a.y.z, a.z.z};
  r.p = -r.dir(a.p);
  return r;
}
// y 軸が a から b へ向く行列(腕や足のように、2点を結ぶ部品に使う)。hint: x 軸のめやす
inline M4 mBone(V3 a, V3 b, V3 hint) {
  M4 m;
  m.y = norm(b - a);
  V3 x = hint - m.y * dot(hint, m.y);
  if (len2(x) < 1e-6f) x = std::fabs(m.y.x) < 0.9f ? V3(1, 0, 0) - m.y * m.y.x : V3(0, 0, 1) - m.y * m.y.z;
  m.x = norm(x), m.z = cross(m.x, m.y), m.p = a;
  return m;
}
