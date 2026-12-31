// 空の雲を立体で計算して、ぐるり360度の絵(assets/sky/clouds.webp のもと)にする。
//   g++ -O3 -march=native -ffast-math -fopenmp clouds.cpp -o clouds && ./clouds 8192 1024 2 clouds.pgm && python3 clouds_pack.py clouds.pgm ../../assets/sky
// 出す絵は白黒を4段に重ねたもの(上から): 昼の日の光・夕方の日の光・空からの光・不透明さ。色は js/sky.js が、時間帯に合わせて付ける。
//   横 = 方角(u = atan2(z, x) / 2π + 0.5。x = 東・z = 南)、縦 = 高さの角度(下から v = (角度 / 90度) の 2/3 乗。地平線に近いほど細かい)
// 中身: 積雲(ふもとが平らで、上がもくもくした雲)約2千個を、球のかたまり + 泡のようなでこぼこで作り、光が雲の中を散らばりながら
//   進む量を、目からの線にそって足していく。うしろに、高い空のすじ雲(巻雲)
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <vector>
using std::max; using std::min;
struct V { float x, y, z; };
static V operator+(V a, V b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
static V operator*(V a, float k) { return {a.x * k, a.y * k, a.z * k}; }
static float dot(V a, V b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static V norm(V a) { return a * (1.f / std::sqrt(dot(a, a))); }
static float cl(float v, float a = 0, float b = 1) { return v < a ? a : v > b ? b : v; }
static float ss(float a, float b, float x) { x = cl((x - a) / (b - a)); return x * x * (3 - 2 * x); }
static float mix(float a, float b, float t) { return a + (b - a) * t; }
static const float PI = 3.14159265f, RE = 6371000.f;

static uint32_t hi(uint32_t x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }
static float h3(int x, int y, int z, int s) { return hi(uint32_t(x) * 73856093U ^ uint32_t(y) * 19349663U ^ uint32_t(z) * 83492791U ^ uint32_t(s) * 2654435761U) * (1.f / 4294967296.f); }
struct Rng { uint32_t s; float operator()() { s = s * 1664525U + 1013904223U; return (hi(s) >> 8) * (1.f / 16777216.f); } };

// ---- 泡のようなでこぼこ(つながる 128 の立体)。1 = 泡のまん中、0 = 泡と泡のすき間
static const int N = 128;
static std::vector<float> VOL(N *N *N);
static float bubble(float x, float y, float z, int per, int s) {
  int ix = (int)std::floor(x), iy = (int)std::floor(y), iz = (int)std::floor(z);
  float best = 9;
  for (int k = -1; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    int cx = ix + i, cy = iy + j, cz = iz + k, wx = ((cx % per) + per) % per, wy = ((cy % per) + per) % per, wz = ((cz % per) + per) % per;
    float dx = cx + h3(wx, wy, wz, s) - x, dy = cy + h3(wx, wy, wz, s + 1) - y, dz = cz + h3(wx, wy, wz, s + 2) - z;
    best = min(best, dx * dx + dy * dy + dz * dz);
  }
  return cl(1 - std::sqrt(best) * 0.92f);
}
static void mkVol() {
#pragma omp parallel for schedule(dynamic, 2)
  for (int k = 0; k < N; k++) for (int j = 0; j < N; j++) for (int i = 0; i < N; i++) {
    float x = i / float(N), y = j / float(N), z = k / float(N);
    VOL[(k * N + j) * N + i] = bubble(x * 4, y * 4, z * 4, 4, 11) * 0.58f + bubble(x * 8, y * 8, z * 8, 8, 23) * 0.28f + bubble(x * 16, y * 16, z * 16, 16, 37) * 0.14f;
  }
}
static float vol(float x, float y, float z) { // 1 で1周
  x = (x - std::floor(x)) * N; y = (y - std::floor(y)) * N; z = (z - std::floor(z)) * N;
  int i = (int)x & (N - 1), j = (int)y & (N - 1), k = (int)z & (N - 1), i1 = (i + 1) & (N - 1), j1 = (j + 1) & (N - 1), k1 = (k + 1) & (N - 1);
  float a = x - std::floor(x), b = y - std::floor(y), c = z - std::floor(z);
  auto G = [&](int p, int q, int r) { return VOL[(r * N + q) * N + p]; };
  return mix(mix(mix(G(i, j, k), G(i1, j, k), a), mix(G(i, j1, k), G(i1, j1, k), a), b), mix(mix(G(i, j, k1), G(i1, j, k1), a), mix(G(i, j1, k1), G(i1, j1, k1), a), b), c);
}
// なめらかな2次元のむら
static float vn(float x, float y, int s) {
  int i = (int)std::floor(x), j = (int)std::floor(y);
  float a = x - i, b = y - j;
  a = a * a * a * (a * (a * 6 - 15) + 10); b = b * b * b * (b * (b * 6 - 15) + 10);
  return mix(mix(h3(i, j, 0, s), h3(i + 1, j, 0, s), a), mix(h3(i, j + 1, 0, s), h3(i + 1, j + 1, 0, s), a), b);
}
static float fbm2(float x, float y, int oct, int s) {
  float v = 0, a = 0.5f, t = 0;
  for (int o = 0; o < oct; o++) { v += a * vn(x, y, s + o * 7); t += a; a *= 0.52f; float nx = x * 1.62f - y * 1.18f, ny = x * 1.18f + y * 1.62f; x = nx + 3.7f; y = ny - 1.9f; }
  return v / t;
}

// ---- 積雲
struct Puff { V c; float r; };
struct Cloud { float x, z, R, top, base; int a, n; float thin; };
static std::vector<Puff> PF; static std::vector<Cloud> CL;
static const float SPAN = 72000, CS = 1000; static const int GN = 144;
static std::vector<std::vector<int>> GRID(GN *GN);
static float BASE = 1050;
static void mkClouds(float cover) {
  Rng R{20270101};
  for (int t = 0; t < 26000; t++) {
    float x = (R() * 2 - 1) * SPAN, z = (R() * 2 - 1) * SPAN, d = std::hypot(x, z), u = R(), v = R(), w = R(), q = R();
    if (d > SPAN || d < 2300) continue;
    float f = fbm2(x / 15000 + 7.3f, z / 11000 + 2.1f, 3, 91);
    if (v > ss(0.44f, 0.66f, f) * cover * (1 - 0.55f * ss(20000, 60000, d)) * (1 + 0.9f * ss(10000, 4000, d))) continue;
    float rr = 230 * std::pow(1 - u * 0.985f, -0.46f);
    rr = min(rr, 1500.f) * (0.7f + 0.6f * ss(0.5f, 0.75f, f));
    if (d < 6000) rr = min(rr, 520.f);
    bool hit = false;
    for (auto &c : CL) if (std::hypot(c.x - x, c.z - z) < (c.R + rr) * 0.8f) { hit = true; break; }
    if (hit) continue;
    Cloud c{x, z, rr, 0, BASE + (w - 0.5f) * 130, (int)PF.size(), 0};
    // 向きと細長さ。まん中から少しずれた「塔」を2〜4本立て、そのまわりに低いかたまりを散らす
    float H = rr * (0.30f + 0.62f * q) + 50, dir = 0.35f + (R() - 0.5f) * 1.2f, lng = 1.0f + 0.7f * R(), nar = 0.55f + 0.3f * R(), dx = std::cos(dir), dz = std::sin(dir);
    int n = 12 + int(rr / 34), nt = 2 + int(R() * 3);
    float tx[4], tz[4], th[4];
    for (int i = 0; i < nt; i++) tx[i] = (R() - 0.5f) * 1.2f, tz[i] = (R() - 0.5f) * 0.9f, th[i] = i ? 0.35f + 0.6f * R() : 1;
    c.thin = rr < 330 ? 0.35f + 0.5f * R() : 1; // 小さな雲は、うすい(ちぎれ雲)
    for (int i = 0; i < n; i++) {
      float a = R() * 2 * PI, e = std::sqrt(R()), lx, lz, hh, pr;
      if (i % 5 < 2) { int k = int(R() * nt); float r2 = R(); lx = tx[k] + (R() - 0.5f) * 0.36f; lz = tz[k] + (R() - 0.5f) * 0.36f; hh = H * th[k] * r2; pr = rr * (0.24f - 0.10f * r2) * (0.7f + 0.5f * R()); }
      else { lx = std::cos(a) * e * (0.95f + 0.3f * R()); lz = std::sin(a) * e; hh = H * 0.28f * R() * (1 - e * 0.8f); pr = rr * (0.09f + 0.15f * R()) * (1 - 0.35f * e); }
      lx *= rr * lng; lz *= rr * nar;
      V p{x + lx * dx - lz * dz + hh * 0.3f, c.base + pr * 0.3f + hh, z + lx * dz + lz * dx + hh * 0.1f};
      PF.push_back({p, pr});
      c.top = max(c.top, p.y + pr);
    }
    c.n = n;
    CL.push_back(c);
  }
  for (int i = 0; i < (int)CL.size(); i++) {
    const Cloud &c = CL[i]; float m = c.R * 1.9f + 300;
    for (int gz = max(0, int((c.z - m + SPAN) / CS)); gz <= min(GN - 1, int((c.z + m + SPAN) / CS)); gz++)
      for (int gx = max(0, int((c.x - m + SPAN) / CS)); gx <= min(GN - 1, int((c.x + m + SPAN) / CS)); gx++) GRID[gz * GN + gx].push_back(i);
  }
}
// 雲の表面までのおよその距離(m。中は負)。alt = 海からの高さ
static float sdf(V p, float alt, float &base, float &thin) {
  int gx = int((p.x + SPAN) / CS), gz = int((p.z + SPAN) / CS);
  base = BASE; thin = 1;
  if (gx < 0 || gz < 0 || gx >= GN || gz >= GN) return 900;
  float best = 900;
  for (int i : GRID[gz * GN + gx]) {
    const Cloud &c = CL[i];
    float dh = std::hypot(p.x - c.x, p.z - c.z) - c.R * 1.9f - 60, dv = max(alt - c.top, c.base - 60 - alt), far = max(dh, dv);
    if (far > 200) { best = min(best, far); continue; }
    float k = 0.085f * c.R + 10, s = 0, ik = 1 / k;
    for (int j = c.a; j < c.a + c.n; j++) {
      float dx = p.x - PF[j].c.x, dy = alt - PF[j].c.y, dz = p.z - PF[j].c.z, d = std::sqrt(dx * dx + dy * dy + dz * dz) - PF[j].r;
      if (d < 7 * k) s += std::exp(-d * ik);
    }
    float d = s > 0 ? -k * std::log(s) : 7 * k;
    if (d < best) best = d, base = c.base, thin = c.thin;
  }
  return best;
}
// 濃さ(1m あたりに光がぶつかる割合)。sk: 何もない所を飛ばしてよい距離
static float dens(V p, int lod, float &sk) {
  float alt = p.y + (p.x * p.x + p.z * p.z) / (2 * RE), base, thin, d = sdf(p, alt, base, thin);
  sk = d - 190;
  if (sk > 0) return 0;
  float hf = cl((alt - base) / 380), b1 = vol(p.x / 940, alt / 800 + 0.13f, p.z / 940), b0 = vol(p.z / 3100, alt / 2400, p.x / 3100);
  d -= 190 * (b1 - 0.36f) * (0.5f + 0.5f * hf) + 210 * (b0 - 0.44f);
  if (d > 60) { sk = 0; return 0; }
  float er = 0.42f;
  if (lod < 2) {
    // 泡(約60m・30m・15m)で表面をでこぼこにする。上の方ほど、くっきり
    float b2 = vol(p.z / 245 + b1 * 0.15f, p.x / 245, alt / 215 + b1 * 0.1f);
    d -= (b2 - 0.40f) * mix(46, 88, hf);
    er = 0.80f * (1 - b2 * 1.05f);
    if (lod < 1) { float b3 = vol(alt / 71, p.z / 71 + b2 * 0.2f, p.x / 71); d -= (b3 - 0.40f) * mix(10, 27, hf); er += 0.34f * (0.42f - b3); }
  }
  float r = cl(-d / mix(115, 40, hf));
  if (r <= 0) { sk = 0; return 0; }
  r = cl((r - er * (1.0f - 0.5f * r)) / (1.05f - er)); // ふちの うすい所から、泡のすき間の形に消えていく
  r *= ss(-34, 40, alt - base + 60 * (b1 - 0.4f));
  sk = 0;
  return r * thin * mix(0.030f, 0.085f, hf);
}
static float hg(float c, float g) { float d = 1 + g * g - 2 * g * c; return (1 - g * g) / (d * std::sqrt(d)); }

struct Px { float s[3], a, o; };
static const V SUN[2] = {norm({-0.35f, 0.8f, 0.45f}), norm({-0.6f, 0.35f, 0.5f})};
static Px shoot(float az, float el, Rng &R) {
  Px o{{0, 0, 0}, 0, 0};
  V d{std::cos(az) * std::cos(el), std::sin(el), std::sin(az) * std::cos(el)};
  auto shell = [&](float h) { float b = RE * d.y; return std::sqrt(b * b + 2 * RE * h + h * h) - b; };
  float T = 1, t = shell(BASE - 130), t1 = min(shell(3300), 74000.f), ph[2][4];
  for (int l = 0; l < 2; l++) {
    float c = dot(d, SUN[l]), g = 1;
    for (int n = 0; n < 4; n++, g *= 0.55f) ph[l][n] = 0.72f * hg(c, 0.62f * g) + 0.28f * hg(c, -0.28f * g);
  }
  t += R() * 30;
  float amb = 0;
  for (int it = 0; it < 1400 && t < t1 && T > 0.012f; it++) {
    V p = d * t;
    float sk, k = dens(p, t > 22000 ? 1 : 0, sk);
    if (sk > 0) { t += max(sk * 0.9f, 25.f); continue; }
    float ds = cl(t * 0.0014f, 7, 60);
    if (k > 1e-5f) {
      float q = std::exp(-k * ds), w = T * (1 - q), hz = std::exp(-t / 46000), L[2];
      for (int l = 0; l < 2; l++) {
        float tau = 0, st = 16, at = 0, z;
        for (int i = 0; i < 7; i++) { tau += dens(p + SUN[l] * (at + st * 0.5f), i < 3 ? (i < 1 && t < 9000 ? 0 : 1) : 2, z) * st; at += st; st *= 1.72f; if (tau > 22) break; }
        float a = 1, b = 1, s = 0;
        for (int n = 0; n < 4; n++, a *= 0.58f, b *= 0.36f) s += a * std::exp(-b * tau) * ph[l][n];
        L[l] = s;
      }
      float up = 0, z;
      for (float h : {35.f, 110.f, 270.f}) up += dens(p + V{0, h, 0}, 2, z) * (h * 0.8f);
      float A = 0.40f + 0.60f * std::exp(-0.24f * up);
      o.s[0] += w * L[0] * hz; o.s[1] += w * L[1] * hz; amb += w * A * hz; o.o += w * hz;
      T *= q;
    }
    t += ds * (0.75f + 0.5f * R());
  }
  o.a = amb;
  // 高い空のすじ雲
  if (el > 0.02f) {
    float tc = shell(8600), x = d.x * tc / 1000, z = d.z * tc / 1000, c = 0.86f, s = 0.51f, u = x * c + z * s, w = -x * s + z * c;
    float w1 = fbm2(u * 0.045f, w * 0.05f, 3, 301) - 0.5f, w2 = fbm2(u * 0.05f + 9, w * 0.045f + 4, 3, 331) - 0.5f;
    u += w1 * 34; w += w2 * 20;
    float cov = ss(0.46f, 0.72f, fbm2(u * 0.03f + 3, w * 0.06f + 8, 4, 401)), f = fbm2(u * 0.10f, w * 0.55f, 6, 431), g = fbm2(u * 0.42f, w * 1.7f, 5, 461);
    float op = cov * std::pow(cl((f * 0.72f + g * 0.28f - 0.3f) * 2.0f), 1.7f) * 0.5f * std::exp(-tc / 90000);
    for (int l = 0; l < 2; l++) o.s[l] += T * op * (0.95f + 0.5f * std::pow(max(0.f, dot(d, SUN[l])), 8.f));
    o.a += T * op * 0.95f; o.o += T * op;
  }
  return o;
}
int main(int c, char **v) {
  int W = atoi(v[1]), H = atoi(v[2]), S = atoi(v[3]);
  mkVol(); mkClouds(c > 5 ? atof(v[5]) : 0.5f);
  fprintf(stderr, "clouds %zu puffs %zu\n", CL.size(), PF.size());
  std::vector<float> F(size_t(W) * H * 4);
#pragma omp parallel for schedule(dynamic, 1)
  for (int j = 0; j < H; j++) for (int i = 0; i < W; i++) {
    Rng R{hi(j * 9176 + i * 77 + 5)};
    float a[4] = {0, 0, 0, 0};
    for (int q = 0; q < S; q++) {
      float fv = 1 - (j + (q + R()) / S) / H, az = ((i + R()) / W - 0.5f) * 2 * PI;
      Px p = shoot(az, std::pow(fv, 1.5f) * PI / 2, R);
      a[0] += p.s[0]; a[1] += p.s[1]; a[2] += p.a; a[3] += p.o;
    }
    for (int k = 0; k < 4; k++) F[(size_t(j) * W + i) * 4 + k] = a[k] / S;
  }
  // 日の光の強さは、明るい方から 1.5% の所を 1 として、明るすぎる所はなだらかに頭打ちにする。暗い所の段が見えないよう、平方根で書く
  FILE *f = fopen(v[4], "wb");
  fprintf(f, "P5\n%d %d\n255\n", W, H * 4);
  for (int k = 0; k < 4; k++) {
    float g = 1;
    if (k < 2) {
      std::vector<float> s; for (size_t i = k; i < F.size(); i += 4 * 7) if (F[i] > 0.05f) s.push_back(F[i]);
      std::nth_element(s.begin(), s.begin() + s.size() * 985 / 1000, s.end());
      g = 1.0f / s[s.size() * 985 / 1000];
    }
    fprintf(stderr, "band %d gain %.3f\n", k, g);
    std::vector<uint8_t> b(size_t(W) * H);
    for (size_t i = 0; i < b.size(); i++) { float x = F[i * 4 + k] * g; if (k < 2) x = x / (1 + 0.55f * x) * 1.42f; b[i] = (uint8_t)(std::sqrt(cl(x)) * 255 + 0.5f); }
    fwrite(b.data(), 1, b.size(), f);
  }
  fclose(f);
}
