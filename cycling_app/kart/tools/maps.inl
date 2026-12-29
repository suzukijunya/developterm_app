// 光の地図(面の上の光)と、3D の光の格子(宙の光。人・自転車・雨・霧が使う)を焼く
static F enc(F L) { return std::log2(1 + std::max(0.f, L) * 64) / std::log2(1 + 16 * 64.f); } // 画面側の lmDec と対
static uint8_t b8(F v) { return (uint8_t)(sat(v) * 255 + .5f); }
static void savePPM(const std::string& p, const std::vector<uint8_t>& o, int w, int h) { FILE* f = fopen(p.c_str(), "wb"); fprintf(f, "P6\n%d %d\n255\n", w, h), fwrite(o.data(), 1, o.size(), f), fclose(f); }
struct Texel { int tri = -1; F u = 0, v = 0, w = -9; };
// 空いた画素を、まわりの色でうめる(縮めて → 広げる)
static void fillHoles(std::vector<V3>& c, std::vector<F>& w, int W, int H) {
  if (W <= 1 && H <= 1) return;
  int w2 = std::max(1, (W + 1) / 2), h2 = std::max(1, (H + 1) / 2);
  std::vector<V3> c2(w2 * h2);
  std::vector<F> q2(w2 * h2, 0);
  for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) { int o = y * W + x, p = (y / 2) * w2 + x / 2; if (w[o] > 0) c2[p] += c[o] * w[o], q2[p] += w[o]; }
  for (int i = 0; i < w2 * h2; i++) if (q2[i] > 0) c2[i] = c2[i] * (1 / q2[i]), q2[i] = 1;
  bool any = false;
  for (F q : q2) if (q <= 0) any = true;
  if (any) fillHoles(c2, q2, w2, h2);
  for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) { int o = y * W + x; if (w[o] <= 0) c[o] = c2[(y / 2) * w2 + x / 2], w[o] = 1; }
}
static int bakeLM(Scene& S, const char* dir, int spp) {
  const MB& m = S.m;
  int W = MB::LMW, H = m.lmh;
  std::vector<Texel> T((size_t)W * H);
  for (size_t i = 0; i < m.ix.size() / 3; i++) {
    if (!(m.tf[i] & TF_OWN)) continue;
    const Vtx *a = &m.v[m.ix[i * 3]], *b = &m.v[m.ix[i * 3 + 1]], *c = &m.v[m.ix[i * 3 + 2]];
    if (a->lu == 65535) continue;
    F ax = a->lu / 16.f, ay = a->lv / 16.f, bx = b->lu / 16.f, by = b->lv / 16.f, cx = c->lu / 16.f, cy = c->lv / 16.f;
    F D = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (std::fabs(D) < 1e-4f) continue;
    int x0 = (int)std::floor(std::min(ax, std::min(bx, cx)) - .6f), x1 = (int)std::ceil(std::max(ax, std::max(bx, cx)) + .1f), y0 = (int)std::floor(std::min(ay, std::min(by, cy)) - .6f), y1 = (int)std::ceil(std::max(ay, std::max(by, cy)) + .1f);
    for (int y = std::max(0, y0); y <= std::min(H - 1, y1); y++)
      for (int x = std::max(0, x0); x <= std::min(W - 1, x1); x++) {
        F px = x + .5f - ax, py = y + .5f - ay, u = (px * (cy - ay) - (cx - ax) * py) / D, v = ((bx - ax) * py - px * (by - ay)) / D, mn = std::min(u, std::min(v, 1 - u - v));
        F e = .6f / std::sqrt(std::fabs(D)); // 半画素ぶんまでは、外でも受け持つ
        if (mn < -std::min(.35f, e)) continue;
        Texel& t = T[(size_t)y * W + x];
        if (mn > t.w + 1e-4f) t.tri = (int)i, t.u = u, t.v = v, t.w = std::min(mn, 0.f);
      }
  }
  std::vector<V3> C((size_t)W * H), Q((size_t)W * H);
  std::vector<F> K((size_t)W * H, 0);
  std::atomic<long> used{0}, bad{0};
  par(H, [&](int y, Rnd& r) {
    for (int x = 0; x < W; x++) {
      size_t o = (size_t)y * W + x;
      const Texel& t = T[o];
      if (t.tri < 0) continue;
      used++;
      const Vtx *a = &m.v[m.ix[t.tri * 3]], *b = &m.v[m.ix[t.tri * 3 + 1]], *c = &m.v[m.ix[t.tri * 3 + 2]];
      V3 A(a->x, a->y, a->z), B(b->x, b->y, b->z), G(c->x, c->y, c->z), n = norm(cross(B - A, G - A));
      F ax = a->lu / 16.f, ay = a->lv / 16.f, bx = b->lu / 16.f, by = b->lv / 16.f, cx = c->lu / 16.f, cy = c->lv / 16.f, D = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      V3 s, dv;
      int back = 0;
      for (int k = 0; k < spp; k++) {
        F jx = (r.f() - .5f) * .9f, jy = (r.f() - .5f) * .9f;
        F u = t.u + (jx * (cy - ay) - (cx - ax) * jy) / D, v = t.v + ((bx - ax) * jy - jx * (by - ay)) / D;
        u = clampf(u, .001f, .999f), v = clampf(v, .001f, .999f);
        if (u + v > .999f) { F q = .999f / (u + v); u *= q, v *= q; }
        V3 P = A + (B - A) * u + (G - A) * v + n * .012f, d1;
        bool bk = false;
        V3 e = S.gather(P, n, r, 3, &d1, &bk);
        if (bk) back++;
        s += e, dv += d1;
      }
      if (back > spp * .4f) { bad++; continue; }
      F L = s.x * .3f + s.y * .5f + s.z * .2f;
      C[o] = s * (1.f / std::max(1, spp - back)), Q[o] = L > 1e-9f ? dv * (1 / L) : n * .67f, K[o] = 1;
    }
  }, "lm");
  fprintf(stderr, "texels %ld / %d, inside %ld\n", used.load(), W * H, bad.load());
  // ノイズ取りの前に、穴をうめる(となりへ黒がにじまないように)
  std::vector<F> k1 = K, k2 = K;
  fillHoles(C, k1, W, H), fillHoles(Q, k2, W, H);
  savePFM(std::string(dir) + "/lm_raw.pfm", C, W, H);
  OIDN d;
  d.run("RTLightmap", C, nullptr, nullptr, W, H);
  // 向きは、まわり3×3でならす
  std::vector<V3> q2 = Q;
  for (int y = 1; y < H - 1; y++) for (int x = 1; x < W - 1; x++) { size_t o = (size_t)y * W + x; if (K[o] <= 0) continue; V3 s; F w = 0; for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { size_t p = o + j * W + i; if (K[p] <= 0 || T[p].tri < 0) continue; F g = i && j ? 1.f : i || j ? 2.f : 4.f; s += Q[p] * g, w += g; } if (w > 0) q2[o] = s * (1 / w); }
  std::vector<uint8_t> a((size_t)W * H * 3), b(a.size());
  for (size_t i = 0; i < (size_t)W * H; i++) a[i * 3] = b8(enc(C[i].x)), a[i * 3 + 1] = b8(enc(C[i].y)), a[i * 3 + 2] = b8(enc(C[i].z)), b[i * 3] = b8(q2[i].x * .5f + .5f), b[i * 3 + 1] = b8(q2[i].y * .5f + .5f), b[i * 3 + 2] = b8(q2[i].z * .5f + .5f);
  savePPM(std::string(dir) + "/lm.ppm", a, W, H), savePPM(std::string(dir) + "/lmdir.ppm", b, W, H);
  return 0;
}
// 3D の格子
static int bakeSH(Scene& S, const char* dir, int spp) {
  const int nx = SHG_NX, ny = SHG_NY, nz = SHG_NZ, TX = 4, TY = (ny + 3) / 4;
  std::vector<V3> C(nx * ny * nz), Q(nx * ny * nz);
  std::vector<F> K(nx * ny * nz, 0);
  par(ny * nz, [&](int row, Rnd& r) {
    int y = row / nz, z = row % nz;
    for (int x = 0; x < nx; x++) {
      int o = (y * nz + z) * nx + x, back = 0;
      V3 c(SHG_X + x * SHG_DX, SHG_Y + y * SHG_DY, SHG_Z + z * SHG_DX), s, d1;
      for (int k = 0; k < spp; k++) {
        V3 P = c + V3((r.f() - .5f) * SHG_DX * .5f, (r.f() - .5f) * SHG_DY * .5f, (r.f() - .5f) * SHG_DX * .5f), wi, L;
        F d;
        if (S.pick(P, r, wi, d, L) && !S.shadow(P, wi, d)) {
          F mx = std::max(L.x, std::max(L.y, L.z));
          if (mx > 120) L = L * (120 / mx);
          V3 q = L * (1 / (4 * PI));
          s += q, d1 += wi * ((q.x * .3f + q.y * .5f + q.z * .2f) * 3);
        }
        F zc = r.f() * 2 - 1, a = r.f() * TAU, sn = std::sqrt(std::max(0.f, 1 - zc * zc));
        V3 w(sn * std::cos(a), zc, sn * std::sin(a)), q;
        Scene::Hit h;
        if (!S.trace(P, w, h)) q = Scene::sky(w);
        else if (h.back) { back++; continue; }
        else q = S.emission(h, false) * 1.4f + mul(S.albedo(h), S.gather(h.p, h.ns, r, 1));
        F mx = std::max(q.x, std::max(q.y, q.z));
        if (mx > 20) q = q * (20 / mx);
        s += q, d1 += w * ((q.x * .3f + q.y * .5f + q.z * .2f) * 3);
      }
      if (back > spp * .3f) continue;
      s = s * (1.f / spp), d1 = d1 * (1.f / spp);
      F L = s.x * .3f + s.y * .5f + s.z * .2f;
      C[o] = s, Q[o] = L > 1e-9f ? d1 * (1 / L) : V3(), K[o] = 1;
    }
  }, "sh");
  // 壁の中の点は、となりの点からもらう
  for (int it = 0; it < 6; it++) {
    std::vector<V3> c2 = C, q2 = Q;
    std::vector<F> k2 = K;
    for (int y = 0; y < ny; y++) for (int z = 0; z < nz; z++) for (int x = 0; x < nx; x++) {
      int o = (y * nz + z) * nx + x;
      if (K[o] > 0) continue;
      V3 s, d; F w = 0;
      auto add = [&](int a, int b, int c, F g) { if (a < 0 || b < 0 || c < 0 || a >= nx || b >= ny || c >= nz) return; int p = (b * nz + c) * nx + a; if (K[p] > 0) s += C[p] * g, d += Q[p] * g, w += g; };
      add(x - 1, y, z, 1), add(x + 1, y, z, 1), add(x, y, z - 1, 1), add(x, y, z + 1, 1), add(x, y + 1, z, .6f), add(x, y - 1, z, .3f);
      if (w > 0) c2[o] = s * (1 / w), q2[o] = d * (1 / w), k2[o] = 1;
    }
    C.swap(c2), Q.swap(q2), K.swap(k2);
  }
  int W = nx * TX, H = nz * TY;
  std::vector<uint8_t> a((size_t)W * H * 3), b(a.size(), 128);
  for (int y = 0; y < ny; y++) for (int z = 0; z < nz; z++) for (int x = 0; x < nx; x++) {
    int o = (y * nz + z) * nx + x;
    size_t p = ((size_t)((y / TX) * nz + z) * W + (y % TX) * nx + x) * 3;
    a[p] = b8(enc(C[o].x)), a[p + 1] = b8(enc(C[o].y)), a[p + 2] = b8(enc(C[o].z)), b[p] = b8(Q[o].x / 6 + .5f), b[p + 1] = b8(Q[o].y / 6 + .5f), b[p + 2] = b8(Q[o].z / 6 + .5f);
  }
  savePPM(std::string(dir) + "/sh0.ppm", a, W, H), savePPM(std::string(dir) + "/sh1.ppm", b, W, H);
  return 0;
}
// wasm の形と同じかを確かめるための番号
static int geoHash(Scene& S) {
  uint32_t h = 2166136261u;
  auto f = [&](uint32_t x) { h = (h ^ x) * 16777619u; };
  for (const Vtx& v : S.m.v) f(v.lu), f(v.lv), f(v.m);
  for (uint32_t i : S.m.ix) f(i);
  printf("verts %zu tris %zu lm %d hash %08x\n", S.m.v.size(), S.m.ix.size() / 3, S.m.lmh, h);
  return 0;
}
