// カメラから見た絵(お手本。画面の絵は、これに近づける)
struct OIDN { // ノイズ取り(libOpenImageDenoise。あれば使う)
  void* L = nullptr;
  template <class T> T fn(const char* n) { return (T)dlsym(L, n); }
  bool open() { const char* p = getenv("OIDN_LIB"); if (!L && p) L = dlopen(p, RTLD_NOW); return L; }
  // type: "RT" か "RTLightmap"
  void run(const char* type, std::vector<V3>& c, const std::vector<V3>* al, const std::vector<V3>* no, int w, int h) {
    if (!open()) return;
    typedef void* P;
    auto dev = fn<P (*)(int)>("oidnNewDevice")(0);
    fn<void (*)(P)>("oidnCommitDevice")(dev);
    auto f = fn<P (*)(P, const char*)>("oidnNewFilter")(dev, type);
    auto img = fn<void (*)(P, const char*, void*, int, size_t, size_t, size_t, size_t, size_t)>("oidnSetSharedFilterImage");
    std::vector<V3> o(c.size());
    img(f, "color", c.data(), 3, w, h, 0, 12, (size_t)w * 12);
    if (al) img(f, "albedo", (void*)al->data(), 3, w, h, 0, 12, (size_t)w * 12);
    if (no) img(f, "normal", (void*)no->data(), 3, w, h, 0, 12, (size_t)w * 12);
    img(f, "output", o.data(), 3, w, h, 0, 12, (size_t)w * 12);
    if (std::string(type) == "RT") fn<void (*)(P, const char*, bool)>("oidnSetFilter1b")(f, "hdr", true);
    fn<void (*)(P)>("oidnCommitFilter")(f), fn<void (*)(P)>("oidnExecuteFilter")(f);
    const char* e = nullptr;
    if (fn<int (*)(P, const char**)>("oidnGetDeviceError")(dev, &e) != 0) fprintf(stderr, "oidn: %s\n", e); else c.swap(o);
    fn<void (*)(P)>("oidnReleaseFilter")(f), fn<void (*)(P)>("oidnReleaseDevice")(dev);
  }
};
static void savePFM(const std::string& p, const std::vector<V3>& c, int w, int h) { FILE* f = fopen(p.c_str(), "wb"); fprintf(f, "PF\n%d %d\n-1.0\n", w, h); fwrite(c.data(), 12, c.size(), f); fclose(f); }
static F fres(F c, F f0) { F k = 1 - sat(c); return f0 + (1 - f0) * k * k * k * k * k; }
static V3 reflectV(V3 d, V3 n) { return d - n * (2 * dot(d, n)); }
// 1本の視線の色
static V3 radiance(const Scene& S, V3 o, V3 d, Rnd& r, V3* al, V3* no, F fog = .0042f) {
  V3 thr(1, 1, 1), L;
  for (int k = 0; k < 7; k++) {
    Scene::Hit h;
    bool hit = S.trace(o, d, h, 3);
    // 霧: 途中の1点に届いている光を足す
    F D = hit ? h.d : 400, tr = std::exp(-fog * D);
    if (k < 2) {
      F q = r.f(), x = -std::log(1 - q * (1 - tr)) / fog;
      V3 P = o + d * x, wi, Li;
      F ld;
      V3 in = Scene::sky(V3(0, .3f, 0)) * .6f;
      if (S.pick(P, r, wi, ld, Li) && !S.shadow(P, wi, ld)) { F g = .45f, c = dot(d, wi), ph = (1 - g * g) / (4 * PI * std::pow(std::max(1e-3f, 1 + g * g - 2 * g * c), 1.5f)); Li = Li * ph; F mx = std::max(Li.x, std::max(Li.y, Li.z)); if (mx > 4) Li = Li * (4 / mx); in += Li; }
      L += mul(thr, in) * (1 - tr), thr = thr * tr;
    }
    if (!hit) { L += mul(thr, Scene::sky(d)); if (!k && al) *al = V3(), *no = -d; return L; }
    V3 N = h.ns, A = S.albedo(h), em = S.emission(h, true);
    if (!k && al) *al = len2(em) > 0 ? V3(1, 1, 1) : A, *no = N;
    F rough = 1, f0 = .04f;
    int m = h.a->m;
    F wet = h.a->a / 255.f;
    V3 mn = N;
    bool road = m == M_ASPHALT || m == M_WALK || m == M_STONE || m == M_DECK || m == M_FLOOR || m == M_MARK;
    if (h.glass) {
      if (r.f() < fres(-dot(d, N), .05f)) { o = h.p + N * .002f, d = reflectV(d, N); continue; }
      o = h.p + d * .003f, thr = thr * .96f; continue;
    }
    if (m == M_WATER) {
      F x = h.p.x, z = h.p.z;
      mn = norm(V3(.022f * noise2(x * 1.7f, z * 1.7f) + .02f * noise2(x * 5.1f, z * 5.3f), 1, .022f * noise2(x * 1.7f + 40, z * 1.7f) + .02f * noise2(x * 5.1f + 9, z * 5.3f)));
      rough = .02f, f0 = .025f;
    } else if (road) {
      F pud = smooth(.02f, .32f, fbm(h.p.x * .22f, h.p.z * .22f, 3) + .1f) * wet;
      rough = mix(mix(.42f, .16f, wet), .018f, pud), f0 = .035f;
      if (m == M_FLOOR) rough = .09f;
      A = A * mix(1, .62f, wet);
    } else if (m == M_WTILE) rough = .07f; else if (m == M_METAL) rough = .3f, f0 = .3f; else if (m == M_WINDOW) rough = .012f, f0 = .06f; else if (m == M_PAINT) rough = mix(.12f, .7f, wet); else rough = .6f;
    L += mul(thr, em);
    // 映り込みか、ふつうの面か
    F a = rough * rough;
    F u1 = r.f(), u2 = r.f() * TAU, ct = std::sqrt((1 - u1) / (1 + (a * a - 1) * u1)), st = std::sqrt(std::max(0.f, 1 - ct * ct));
    V3 T = std::fabs(mn.y) < .9f ? norm(cross(mn, V3(0, 1, 0))) : norm(cross(mn, V3(1, 0, 0))), B = cross(mn, T);
    V3 H = norm(T * (st * std::cos(u2)) + B * (st * std::sin(u2)) + mn * ct);
    F fr = fres(-dot(d, H), f0), ps = clampf(fr, .1f, .9f);
    if (r.f() < ps) {
      V3 q = reflectV(d, H);
      if (dot(q, N) <= 0) return L;
      thr = thr * (fr / ps), o = h.p + N * .003f, d = q;
      if (rough > .5f && k > 1) return L;
      continue;
    }
    thr = mul(thr, A) * ((1 - fr) / (1 - ps));
    if (m == M_EMIT || m == M_SIGN) return L;
    L += mul(thr, S.gather(h.p, N, r, 2));
    return L;
  }
  return L;
}
static int view(Scene& S, int c, char** v) {
  if (c < 11) return 1;
  int W = atoi(v[1]), H = atoi(v[2]), spp = atoi(v[3]);
  F a[7];
  for (int i = 0; i < 7; i++) a[i] = (F)atof(v[4 + i]);
  V3 eye = S.t.pos(a[0], a[1], a[2]), at = S.t.pos(a[3], a[4], a[5]);
  if (c > 11 && std::string(v[11]) == "abs") eye = {a[0], a[2], a[1]}, at = {a[3], a[5], a[4]};
  V3 f = norm(at - eye), rr = norm(cross(f, V3(0, 1, 0))), u = cross(rr, f);
  F tn = std::tan(a[6] * PI / 360);
  std::vector<V3> C(W * H), A(W * H), N(W * H);
  par(H, [&](int y, Rnd& r) {
    for (int x = 0; x < W; x++) {
      V3 s, al, no;
      for (int k = 0; k < spp; k++) {
        F px = ((x + r.f()) / W * 2 - 1) * tn * W / H, py = (1 - (y + r.f()) / H * 2) * tn;
        V3 q, n1, l = radiance(S, eye, norm(f + rr * px + u * py), r, &q, &n1);
        F mx = std::max(l.x, std::max(l.y, l.z));
        if (mx > 60) l = l * (60 / mx);
        s += l, al += q, no += n1;
      }
      C[y * W + x] = s * (1.f / spp), A[y * W + x] = al * (1.f / spp), N[y * W + x] = norm(no);
    }
  });
  OIDN().run("RT", C, &A, &N, W, H);
  savePFM(v[0], C, W, H);
  return 0;
}
