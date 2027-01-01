// wear.cpp の続き: 服ごとの型紙・布の落ち着かせ方・書き出し
enum { JERSEY, SLEEVE, COLLAR, POCKET, SHORTS, COVER, GLOVE, SOCK, SHOE, SOLE, DIAL };
static vector<int> armB[2], handB[2], midB, legB[2]; // 0: 左(x>0) 1: 右
static V SH[2], EL[2], WR[2], UD[2], FD[2];
static D sumW(const vector<float>& w, const vector<int>& b) { D s = 0; for (int i : b) s += w[i]; return s; }
static D armT(V p, int s) { return dot(p - SH[s], UD[s]); }
static D wristT(V p, int s) { return dot(p - WR[s], FD[s]); }
static int armSide(const vector<float>& w, D& a) { D l = sumW(w, armB[0]), r = sumW(w, armB[1]); a = max(l, r); return l >= r ? 0 : 1; }
static const D SLEEVE_T = 22.0;
static D hemZ(V p) { return mix({96.5, 0, 0}, {91.0, 0, 0}, sst(-9, 8, p.y)).x; }
static D collarZ(V p) { D a = atan2(fabs(p.x), 2 - p.y) * 180 / M_PI; return 151.5 + 5.7 * sst(6, 60, a) - 1.1 * sst(95, 180, a); }
static D fJersey(V p, const vector<float>& w) { D a; int s = armSide(w, a); return a > 0.5 ? SLEEVE_T - armT(p, s) : min(p.z - hemZ(p), collarZ(p) - p.z); }
static D legZ(V p) { return 54.2 - 0.08 * p.y; }
static D fill(V p) { return 1.15 * exp(-pow(p.x / 3.6, 2)) * sst(-5, 1, p.y) * sst(97, 91, p.z) * sst(72, 77, p.z); } // おしりのまん中は、パッドと布でうまる
static D fShorts(V p, const vector<float>& w) { D a; armSide(w, a); return a > 0.5 ? -10 : min(103 - p.z, p.z - legZ(p)); }
static D fCover(V p, const vector<float>& w) { D a; int s = armSide(w, a); return a > 0.5 ? min(armT(p, s) - 19.0, 0.6 - wristT(p, s)) : -10; }
static D fGlove(V p, const vector<float>& w) { D a; int s = armSide(w, a); return a > 0.5 ? min(wristT(p, s) + 2.4, (0.45 - sumW(w, midB)) * 5) : -10; }
static D zOpen(D s) { D e = s + 0.3; return 7.1 + (e < 0 ? 0.046 : 0.100) * e * e; } // くつのはき口の高さ(s: かかとの骨から、つま先への長さ)
static D lean(D s, D z) { return 1.75 * sst(3.5, 10, z) * sst(1, -6, s); } // かかとの革は、上ほど足首へ寄る
static V FT0[2], FTD[2]; // 足首の骨・つま先の向き
static D fSock(V p, const vector<float>& w) { return max(sumW(w, legB[0]), sumW(w, legB[1])) > 0.5 ? min(27.5 - p.z, p.z - 3) : -10; }
static D fSockCut(V p, const vector<float>& w) { int k = p.x > 0 ? 0 : 1; D s = dot(p - FT0[k], FTD[k]); return min(fSock(p, w), s > 9 ? -2 : p.z - zOpen(s - lean(s, p.z)) + 1.9); } // くつの中は、作らない

static Cloth cut(const string& name, const Grid& g, D L, D (*f)(V, const vector<float>&)) {
  Cloth c; c.name = name; vector<D> v(F.p.size()); for (size_t i = 0; i < v.size(); i++) v[i] = f(F.p[i], FW0[i]); c.m = compact(clip(F, v)); remesh(c.m, L, &g); weightsFromBody(c, g);
  auto R = rings(c.m.p.size(), c.m.t); for (int k = 0; k < 6; k++) { auto q = c.w; for (size_t i = 0; i < q.size(); i++) for (int b = 0; b < NB; b++) { float s = 0; for (int j : R[i]) s += q[j][b]; c.w[i][b] = 0.5f * q[i][b] + 0.5f * s / R[i].size(); } } top4(c.w);
  size_t n = c.m.p.size(); c.h.assign(n, 0.3), c.slackU.assign(n, 1), c.slackV.assign(n, 1), c.grip.assign(n, 0.0004), c.part.assign(n, 0), c.ao.assign(n, 1), c.str.assign(n, 1);
  fprintf(stderr, "%s: %zu points %zu faces\n", name.c_str(), n, c.m.t.size()); return c;
}
// 型紙: 体から h だけ離した所で、布をぴんと張る(くぼみ・割れ目は、布がまたぐ)
static void taut(Cloth& c, int n, D k = 0.5) {
  auto B = border(c.m); auto N = normals(c.m.p, c.m.t); auto R = rings(c.m.p.size(), c.m.t); for (size_t i = 0; i < c.m.p.size(); i++) c.m.p[i] += N[i] * c.h[i]; auto cv = c.cv;
  for (int it = 0; it < n; it++) { auto q = c.m.p;
#pragma omp parallel for schedule(static, 256)
    for (size_t i = 0; i < q.size(); i++) { if (B[i]) continue; V s; for (int j : R[i]) s += q[j]; V x = mix(q[i], s * (1.0 / R[i].size()), k), nn; D sd = bodyDist(x, cv[i], F.p, FN, &nn); if (sd < c.h[i]) x += nn * (c.h[i] - sd); c.m.p[i] = x; } }
  c.q0 = c.t0 = c.m.p; c.edge = edgeDist(c.m);
}
static void ease(Cloth& c, vector<V>& x, const vector<V>& P, int it, D lim) { // lim: となりの面との向きの差(内積)がこれより小さい所
  size_t n = x.size(); auto R = rings(n, c.m.t); auto B = border(c.m); vector<D> w(n, 0.0); auto N = normals(x, c.m.t); auto FNp = normals(P, F.t); auto cv = c.cv; int cnt = 0;
  for (size_t i = 0; i < n; i++) { D m = 1; for (int j : R[i]) m = min(m, dot(N[i], N[j])); if (m < lim) w[i] = 1, cnt++; } for (int k = 0; k < 4; k++) { auto q = w; for (size_t i = 0; i < n; i++) for (int j : R[i]) w[i] = max(w[i], q[j] * 0.8); } for (size_t i = 0; i < n; i++) if (B[i]) w[i] = 0;
  for (int k = 0; k < it; k++) { auto q = x;
#pragma omp parallel for schedule(static, 256)
    for (size_t i = 0; i < n; i++) { if (w[i] < 0.05) continue; V s; for (int j : R[i]) s += q[j]; V y = mix(q[i], s * (1.0 / R[i].size()), 0.5 * w[i]), nn; D sd = bodyDist(y, cv[i], P, FNp, &nn); if (sd < c.h[i]) y += nn * (c.h[i] - sd); x[i] = y; } }
  fprintf(stderr, "%s ease: %d points\n", c.name.c_str(), cnt);
}
static void drape(Cloth& c, const function<void(Sim&)>& set, int settle = 100) {
  Sim s(c); set(s); vector<vector<V>> T; for (int k = 0; k < 12; k++) T.push_back(lbs(c.m.p, c.w, pose[k])); auto R = rings(c.m.p.size(), c.m.t);
  auto fin = [&](vector<V> x) { auto q = x; for (int k = 0; k < 2; k++) { for (size_t i = 0; i < x.size(); i++) { V a; for (int j : R[i]) a += x[j]; q[i] = c.edge[i] < 0.01 ? x[i] : mix(x[i], a * (1.0 / R[i].size()), 0.4); } x = q; } return x; };
  s.start(pose[0]); s.run(FP[0], FP[0], T[0], T[0], settle); for (int k = 0; k < 6; k++) s.run(FP[k], FP[k + 1], T[k], T[k + 1], 8); s.run(FP[6], FP[6], T[6], T[6], 40); c.xb = fin(s.x);
  for (int k = 6; k < 12; k++) s.run(FP[k], FP[(k + 1) % 12], T[k], T[(k + 1) % 12], 8); s.run(FP[0], FP[0], T[0], T[0], 40); c.xa = fin(s.x); if (c.easeIt) ease(c, c.xa, FP[0], c.easeIt, c.easeLim), ease(c, c.xb, FP[6], c.easeIt, c.easeLim);
  D mx = 0, av = 0; for (size_t i = 0; i < c.xa.size(); i++) { D d = len(c.xa[i] - T[0][i]); mx = max(mx, d), av += d; } fprintf(stderr, "%s drape: moved avg %.2f max %.2f cm\n", c.name.c_str(), av / c.xa.size(), mx);
  for (size_t i = 0; i < c.xa.size(); i++) { D a = 0, b = 0; for (int j : R[i]) a += len(c.xa[i] - c.xa[j]), b += len(c.m.p[i] - c.m.p[j]); c.str[i] = a / b; }
}
static void rest(Cloth& c) {
  c.A = toRest(c.xa, c.w, pose[0]), c.B = toRest(c.xb, c.w, pose[6]); if (c.t0.size() != c.A.size()) return;
  auto R = rings(c.A.size(), c.m.t); int cut = 0; vector<D> all; for (auto* q : {&c.A, &c.B}) { vector<D> k(q->size()); for (size_t i = 0; i < k.size(); i++) { D d = len((*q)[i] - c.t0[i]); all.push_back(d); const D M = 3.0; k[i] = d > M ? (M + 1.2 * (1 - exp(-(d - M) / 1.2))) / d : 1; cut += d > M; } for (int it = 0; it < 4; it++) { auto p = k; for (size_t i = 0; i < k.size(); i++) { D s = p[i]; for (int j : R[i]) s += p[j]; k[i] = min(p[i], s / (R[i].size() + 1)); } } for (size_t i = 0; i < k.size(); i++) (*q)[i] = c.t0[i] + ((*q)[i] - c.t0[i]) * k[i]; }
  sort(all.begin(), all.end()); fprintf(stderr, "%s rest offset: mid %.2f 90%% %.2f 99%% %.2f max %.2f, soft-limited %d\n", c.name.c_str(), all[all.size() / 2], all[all.size() * 9 / 10], all[all.size() * 99 / 100], all.back(), cut);
}
static void rigid(Cloth& c) { c.xa = lbs(c.m.p, c.w, pose[0]), c.xb = lbs(c.m.p, c.w, pose[6]), c.A = c.B = c.m.p; }

static vector<D> cov; // 体の点が、服のふちから、どれだけ中にあるか(cm。+ は隠れる)
static vector<char> hid; // 服にすっかり隠れる体の面
static void hideBody() {
  for (int i = 0; i < NV; i++) { vector<float> w(NB, 0.f); for (int k = 0; k < 4; k++) w[bJ[i][k]] += bW[i][k]; V p = bP[i]; cov.push_back(max({fJersey(p, w), fShorts(p, w), fCover(p, w), fGlove(p, w), fSock(p, w), p.z < 12 ? 7.9 - p.z : -9.0})); }
  hid.assign(NT, 0); int n = 0; for (int i = 0; i < NT; i++) n += hid[i] = cov[bT[i][0]] > 2.4 && cov[bT[i][1]] > 2.4 && cov[bT[i][2]] > 2.4; fprintf(stderr, "hidden body faces: %d / %d\n", n, NT);
}

static void push(Cloth& c, int from) { c.w.push_back(vector<float>(c.w[from])), c.part.push_back(c.part[from]), c.edge.push_back(c.edge[from]), c.ao.push_back(1), c.str.push_back(c.str[from]), c.q0.push_back(V(c.q0[from])); if (!c.t0.empty()) c.t0.push_back(V(c.t0[from])); }
// すそ・そで口などの切り口: 布の厚みと、内側への折り返しを足す
static void rim(Cloth& c, D th, D dep, const function<bool(int)>& ok = nullptr, const function<D(int)>& amt = nullptr) {
  unordered_map<uint64_t, int> cnt; for (auto& q : c.m.t) for (int k = 0; k < 3; k++) cnt[ek(q[k], q[(k + 1) % 3])]++; map<int, array<int, 2>> id; vector<array<int, 3>> be; // 辺と、むかいの点
  for (auto& q : c.m.t) for (int k = 0; k < 3; k++) { int a = q[k], b = q[(k + 1) % 3]; if (cnt[ek(a, b)] == 1 && (!ok || (ok(a) && ok(b)))) be.push_back({a, b, q[(k + 2) % 3]}); }
  vector<V> N[2] = {normals(c.xa, c.m.t), normals(c.xb, c.m.t)}; map<int, array<V, 2>> in;
  for (auto& [a, b, o] : be) for (int s = 0; s < 2; s++) { auto& x = s ? c.xb : c.xa; V t = unit(x[b] - x[a]), e = x[o] - x[a]; e = unit(e - t * dot(e, t)); in[a][s] += e, in[b][s] += e; }
  for (auto& [v, e] : in) { id[v] = {(int)c.xa.size(), (int)c.xa.size() + 1}; for (int r = 0; r < 2; r++) { for (int s = 0; s < 2; s++) { auto& x = s ? c.xb : c.xa; D k = amt ? amt(v) : 1; x.push_back(x[v] - N[s][v] * (th * k) + unit(e[s]) * (r ? dep * k : 0.0)); } c.m.p.push_back(V(c.m.p[v])), push(c, v); } c.ao[id[v][1]] = 0.2; }
  for (auto& [a, b, o] : be) { auto &p = id[a], &q = id[b]; c.m.t.push_back({b, a, p[0]}), c.m.t.push_back({b, p[0], q[0]}), c.m.t.push_back({q[0], p[0], p[1]}), c.m.t.push_back({q[0], p[1], q[1]}); }
}

// 背中の3つのポケット: ジャージの上に、もう1枚の布を縫いつけ、中身のふくらみに布をかぶせる
static Cloth pockets(const Cloth& j) {
  // 横の位置(中心から、胴まわりにそって)u と、すそからの高さ v
  auto uv = [&](V q) { D ang = atan2(q.x, q.y + 3.5); return array<D, 2>{ang * 15.5, q.z - 92.0}; };
  const D U = 19.5, V0 = 2.2, V1 = 17.5; auto top = [&](D u) { return V1 - 0.9 * (1 - pow(fabs(u) / U, 2.0)) + 1.6 * sst(8, U, fabs(u)) * 0.6; };
  vector<D> f(j.m.p.size()); for (size_t i = 0; i < f.size(); i++) { auto [u, v] = uv(j.q0[i]); bool back = j.q0[i].y > -6 && j.part[i] == JERSEY && j.edge[i] >= 0; f[i] = back ? min({U - fabs(u), v - V0, top(u) - v}) : -5; }
  // 切り取りながら、もとの点の番号を覚える
  Cloth c; c.name = "pocket"; unordered_map<uint64_t, int> cutm; vector<int> id(f.size(), -1); auto add = [&](int a, int b, D t) { int r = (int)c.m.p.size(); c.m.p.push_back(mix(j.m.p[a], j.m.p[b], t)), c.q0.push_back(mix(j.q0[a], j.q0[b], t)), c.t0.push_back(mix(j.t0[a], j.t0[b], t)), c.xa.push_back(mix(j.xa[a], j.xa[b], t)), c.xb.push_back(mix(j.xb[a], j.xb[b], t)); vector<float> w(NB); for (int k = 0; k < NB; k++) w[k] = (float)(j.w[a][k] * (1 - t) + j.w[b][k] * t); c.w.push_back(w), c.str.push_back(1), c.ao.push_back(1); return r; };
  auto vtx = [&](int i) { return id[i] >= 0 ? id[i] : id[i] = add(i, i, 0); }; auto mid = [&](int a, int b) { auto k = ek(a, b); auto it = cutm.find(k); if (it != cutm.end()) return it->second; return cutm[k] = add(a, b, f[a] / (f[a] - f[b])); };
  for (auto& q : j.m.t) { vector<int> g; for (int k = 0; k < 3; k++) { int a = q[k], b = q[(k + 1) % 3]; if (f[a] > 0) g.push_back(vtx(a)); if ((f[a] > 0) != (f[b] > 0)) g.push_back(mid(a, b)); } for (size_t k = 2; k < g.size(); k++) c.m.t.push_back({g[0], g[k - 1], g[k]}); }
  top4(c.w); size_t n = c.m.p.size(); c.part.assign(n, POCKET); vector<D> h(n), ho(n), pin(n); auto R = rings(n, c.m.t); c.edge.resize(n);
  const D S1 = 6.6; // まん中のポケットの半分の幅
  auto box = [](D x, D a, D b, D r) { return sst(a - r, a + r, x) * (1 - sst(b - r, b + r, x)); };
  for (size_t i = 0; i < n; i++) { auto [u, v] = uv(c.q0[i]); D t = top(u); c.edge[i] = t - v; // 上のふちまで
    D sew = min({U - fabs(u), v - V0, fabs(fabs(u) - S1)}); pin[i] = sew < 0.32;
    D w = 0; // 中身: まん中 = スマホ、左 = 補給食が3本、右 = たたんだウインドブレーカー
    if (fabs(u) < S1) { D e = u + 0.07 * (v - 9); w = 1.0 * box(e, -3.75, 3.75, 0.45) * box(v, 3.3, 16.4, 0.45); }
    else if (u > 0) for (int b = 0; b < 3; b++) { D cx = 9.6 + b * 3.0, e = (u - cx - 0.06 * (v - 8)) / 1.45, k = box(v, 3.6, 14.2 + b * 1.3, 0.9); w = max(w, 1.5 * sqrt(max(0.0, 1 - e * e)) * k); }
    else { D e = (-u - 12.6) / 5.3, k = (v - 7.6) / 5.0; w = 2.1 * pow(max(0.0, 1 - pow(fabs(e), 2.4) - pow(fabs(k), 2.8)), 0.6) * (1 + 0.16 * sin(u * 1.5 + v * 0.8) + 0.10 * sin(v * 2.3 - u * 0.7)); }
    ho[i] = pin[i] ? 0.05 : max(w, 0.16 + 0.55 * sst(6, 0.3, t - v)); h[i] = ho[i]; }
  for (int it = 0; it < 900; it++) { auto q = h; for (size_t i = 0; i < n; i++) { if (pin[i]) continue; D s = 0; for (int k : R[i]) s += q[k]; h[i] = max(ho[i], 0.1 * q[i] + 0.9 * s / R[i].size()); } }
  for (size_t i = 0; i < n; i++) { auto [u, v] = uv(c.q0[i]); D loose = clampd(h[i] - ho[i], 0, 1.2); h[i] += pin[i] ? 0 : loose * 0.16 * sin(u * 1.7 + 0.9 * sin(v * 0.8)) * sst(0, 2, v - V0); }
  auto na = normals(j.xa, j.m.t), nb = normals(j.xb, j.m.t); (void)na, (void)nb; auto n1 = normals(c.xa, c.m.t), n2 = normals(c.xb, c.m.t); for (int k = 0; k < 12; k++) { auto a = n1, b = n2; for (size_t i = 0; i < n; i++) { V s = a[i], t = b[i]; for (int r : R[i]) s += a[r], t += b[r]; n1[i] = unit(s), n2[i] = unit(t); } }
  auto n0 = normals(c.t0, c.m.t); for (size_t i = 0; i < n; i++) c.t0[i] += n0[i] * (h[i] + 0.06), c.xa[i] += n1[i] * (h[i] + 0.06), c.xb[i] += n2[i] * (h[i] + 0.06), c.q0[i] = V{uv(c.q0[i])[0], uv(c.q0[i])[1], h[i]};
  fprintf(stderr, "pocket: %zu points\n", n); return c;
}

// くつ: 形の表(足の長さにそった、幅・高さ)から作る。q0 = (外側への横, かかとからの長さ, 高さ)
static D tab(const vector<array<D, 2>>& t, D x) { if (x <= t[0][0]) return t[0][1]; for (size_t i = 1; i < t.size(); i++) if (x < t[i][0]) { D u = (x - t[i - 1][0]) / (t[i][0] - t[i - 1][0]); auto sl = [&](int k) { int a = max(0, k - 1), b = min((int)t.size() - 1, k + 1); return (t[b][1] - t[a][1]) / (t[b][0] - t[a][0]); }; D hh = t[i][0] - t[i - 1][0], m0 = sl((int)i - 1) * hh, m1 = sl((int)i) * hh; return (2 * u * u * u - 3 * u * u + 1) * t[i - 1][1] + (u * u * u - 2 * u * u + u) * m0 + (-2 * u * u * u + 3 * u * u) * t[i][1] + (u * u * u - u * u) * m1; } return t.back()[1]; }
static Cloth shoe(int side) {
  Cloth c; c.name = "shoe"; V an = bone[bi(side ? "R_Foot" : "L_Foot")], toe = bone[bi(side ? "R_Toe0" : "L_Toe0")]; V d = unit(V{toe.x - an.x, toe.y - an.y, 0}), l = V{-d.y, d.x, 0} * (side ? -1 : 1); int fb = bi(side ? "R_Foot" : "L_Foot");
  const D s0 = -7.5, s1 = 22.7; vector<array<D, 2>> WL{{-7.5, 3.9}, {-4, 4.5}, {0, 4.75}, {4, 5.1}, {8, 5.9}, {12, 6.6}, {15, 6.6}, {19, 5.9}, {23, 5}}, WM{{-7.5, 2.7}, {-4, 3.3}, {0, 3.75}, {4, 3.3}, {8, 3.5}, {12, 4.7}, {15, 5.2}, {19, 5.2}, {23, 4.8}}, HT{{-7.5, 11}, {-2, 12.2}, {2, 11.8}, {5, 10.1}, {8, 8.2}, {11, 6.7}, {14, 5.5}, {17, 4.6}, {20, 3.7}, {22.7, 2.6}};
  auto end = [&](D s) { D a = 1; if (s < s0 + 4.4) a = pow(max(0.0, 1 - pow((s0 + 4.4 - s) / 4.4, 2.4)), 1 / 2.4); if (s > s1 - 9.5) a = min(a, pow(max(0.0, 1 - pow((s - s1 + 9.5) / 9.5, 2.3)), 1 / 1.9)); return a; };
  auto z0 = [&](D s) { return 0.25 + 1.35 * sst(13, 24, s) + 0.25 * sst(6, -2, s) * 0.5 + 0.45 * sst(-1, 4, s) * (1 - sst(5, 11, s)); };
  auto cen = [&](D s) { return 0.55 - 0.9 * sst(12, 23, s); };
  auto put = [&](V q, int part, D edge) { c.m.p.push_back(an + d * (q.y + (part == SHOE ? lean(q.y, q.z) : 0)) + l * q.x + V{0, 0, q.z - an.z}), c.q0.push_back(q), c.part.push_back(part), c.edge.push_back(edge), c.ao.push_back(1), c.str.push_back(1); return (int)c.m.p.size() - 1; };
  auto up = [&](D s, D f, D grow = 0) { D e = end(s), w = (f < 0 ? tab(WM, s) : tab(WL, s)), z = z0(s), H = z + (tab(HT, s) - z) * (s > s1 - 9.5 ? pow(e, 0.35) : 1), sn = sin(f), cs = cos(f), cc = cen(s); D x = cc + (w - (f < 0 ? -cc : cc) * 0) * e * (sn < 0 ? -1 : 1) * pow(fabs(sn), 0.74) + (sn < 0 ? -1 : 1) * grow; return V{x, s, z + (H - z) * pow(max(0.0, cs), 0.82)}; };
  // 上の革: 足首の穴で切る
  Mesh m; const int ns = 90, nf = 64; for (int i = 0; i <= ns; i++) { D t = (1 - cos(M_PI * i / ns)) / 2, s = s0 + (s1 - s0) * (0.35 * t + 0.65 * (D)i / ns); for (int k = 0; k <= nf; k++) m.p.push_back(up(s, -M_PI / 2 + M_PI * k / nf)); }
  auto zc = zOpen;
  for (int i = 0; i < ns; i++) for (int k = 0; k < nf; k++) { int a = i * (nf + 1) + k, b = a + 1, e = a + nf + 1, g = e + 1; m.t.push_back({a, b, e}), m.t.push_back({b, g, e}); }
  vector<D> f; for (auto& q : m.p) f.push_back(q.y > 7.5 ? 5 : zc(q.y) - q.z); m = compact(clip(m, f)); remesh(m, 0.62, nullptr, 3);
  // 表が外を向くように
  { V ce{0.5, 6, 2}; auto n = normals(m.p, m.t); D s = 0; for (size_t i = 0; i < m.p.size(); i++) s += dot(n[i], m.p[i] - ce); if (s < 0) for (auto& t : m.t) swap(t[1], t[2]); }
  size_t t0 = 0; auto tri = [&](int a, int b, int e) { c.m.t.push_back({a, b, e}); };
  auto face = [&](V ce) { V w = an + d * ce.y + l * ce.x + V{0, 0, ce.z - an.z}; D s = 0; for (size_t i = t0; i < c.m.t.size(); i++) { auto& q = c.m.t[i]; s += dot(c.m.p[q[0]] - w, cross(c.m.p[q[1]] - w, c.m.p[q[2]] - w)); } if (s < 0) for (size_t i = t0; i < c.m.t.size(); i++) swap(c.m.t[i][1], c.m.t[i][2]); t0 = c.m.t.size(); };
  { auto base = (int)c.m.p.size(); auto ed = edgeDist(m); for (size_t i = 0; i < m.p.size(); i++) { D e = ed[i]; if (m.p[i].z < 3.5 && m.p[i].y > -7.6) e = max(e, 3.0); put(m.p[i], SHOE, e); } for (auto& t : m.t) tri(base + t[0], base + t[1], base + t[2]); face({0.5, 6, 2}); }
  // くつ底: 足の形の板(かかとと、つま先の下は厚い)+ クリート
  { const int n = 72; vector<V> o; for (int i = 0; i <= n; i++) { D t = (1 - cos(M_PI * i / n)) / 2; o.push_back(up(s0 + (s1 - s0) * t, M_PI / 2, 0.12)); } for (int i = n - 1; i > 0; i--) { D t = (1 - cos(M_PI * i / n)) / 2; o.push_back(up(s0 + (s1 - s0) * t, -M_PI / 2, 0.12)); }
    int m0 = (int)o.size(); auto row = [&](D in, D dz) { int b = (int)c.m.p.size(); for (auto& q : o) { V ce{0.5, clampd(q.y, -3.4, 15), 0}; D thick = 0.62 + 0.34 * (1 - sst(-2.5, 0.5, q.y)) + 0.20 * sst(16, 20, q.y); V p = mix(q, {ce.x, ce.y, q.z}, in); p.z = z0(p.y) + (dz > 0 ? dz : dz * thick); put(p, SOLE, 9); } return b; };
    int r[6] = {row(0.06, 0.45), row(-0.012, 0.28), row(-0.012, -0.55), row(0.05, -1.0), row(0.5, -1.0), row(0.995, -1.0)};
    for (int k = 0; k < 5; k++) for (int i = 0; i < m0; i++) { int j = (i + 1) % m0; tri(r[k] + i, r[k + 1] + i, r[k] + j), tri(r[k] + j, r[k + 1] + i, r[k + 1] + j); } face({0.5, 6, 0});
    auto boxq = [&](V a, V b, int part) { int v[8]; for (int i = 0; i < 8; i++) v[i] = -1; static const int Q[6][4] = {{0, 2, 3, 1}, {4, 5, 7, 6}, {0, 1, 5, 4}, {2, 6, 7, 3}, {0, 4, 6, 2}, {1, 3, 7, 5}}; for (auto& q : Q) { int w[4]; for (int k = 0; k < 4; k++) w[k] = put({q[k] & 1 ? b.x : a.x, q[k] & 2 ? b.y : a.y, q[k] & 4 ? b.z : a.z}, part, 9); tri(w[0], w[1], w[2]), tri(w[0], w[2], w[3]); } };
    boxq({-1.6, 9.2, -1.35}, {2.8, 15.2, -0.2}, SOLE); face({0.6, 12, -0.8}); }
  // 締めるダイヤル2つ
  for (int k = 0; k < 2; k++) { D s = k ? 11.3 : 6.9, f0 = 0.42; V p = up(s, f0), a = up(s + 0.5, f0) - p, b = up(s, f0 + 0.1) - p, n = unit(cross(a, b)); if (n.z < 0) n = n * -1; a = unit(a - n * dot(a, n)), b = cross(n, a); const int q = 24; D rr[5] = {1.12, 1.12, 0.98, 0.9, 0.0}, hh[5] = {-0.15, 0.42, 0.62, 0.55, 0.57}; int r[5]; for (int i = 0; i < 5; i++) { r[i] = (int)c.m.p.size(); for (int e = 0; e < q; e++) { D t = 2 * M_PI * e / q, rk = rr[i] * (i == 1 || i == 2 ? 1 + 0.035 * (e % 2 ? 1 : -1) : 1); put(p + a * (cos(t) * rk) + b * (sin(t) * rk) + n * hh[i], DIAL, rr[i]); } } for (int i = 0; i < 4; i++) for (int e = 0; e < q; e++) { int g = (e + 1) % q; tri(r[i] + e, r[i] + g, r[i + 1] + e), tri(r[i] + g, r[i + 1] + g, r[i + 1] + e); } face(p + n * 0.2); }
  size_t n = c.m.p.size(); c.w.assign(n, vector<float>(NB, 0.f)); for (auto& w : c.w) w[fb] = 1; rigid(c); return c;
}

// ---- かげ(まわりに囲まれた所ほど暗い)----
struct Bvh { struct N { V lo, hi; int l, r, a, n; }; vector<N> nd; vector<array<V, 3>> t; vector<int> id; vector<V> ce;
  void build() { id.resize(t.size()); iota(id.begin(), id.end(), 0); for (auto& q : t) ce.push_back((q[0] + q[1] + q[2]) * (1 / 3.0)); nd.reserve(t.size() * 2); rec(0, (int)t.size()); }
  int rec(int a, int b) { int me = (int)nd.size(); nd.push_back({{1e9, 1e9, 1e9}, {-1e9, -1e9, -1e9}, -1, -1, a, b - a}); V lo = nd[me].lo, hi = nd[me].hi; for (int i = a; i < b; i++) for (auto& p : t[id[i]]) lo = {min(lo.x, p.x), min(lo.y, p.y), min(lo.z, p.z)}, hi = {max(hi.x, p.x), max(hi.y, p.y), max(hi.z, p.z)}; nd[me].lo = lo, nd[me].hi = hi; if (b - a <= 4) return me; V e = hi - lo; int ax = e.x > e.y ? (e.x > e.z ? 0 : 2) : (e.y > e.z ? 1 : 2), m = (a + b) / 2; auto k = [&](int i) { V c = ce[i]; return ax == 0 ? c.x : ax == 1 ? c.y : c.z; }; nth_element(id.begin() + a, id.begin() + m, id.begin() + b, [&](int i, int j) { return k(i) < k(j); }); int l = rec(a, m), r = rec(m, b); nd[me].l = l, nd[me].r = r, nd[me].n = 0; return me; }
  D hit(V o, V d, D mx) const { int st[64], n = 0; st[n++] = 0; D best = mx; V iv{1 / (d.x == 0 ? 1e-12 : d.x), 1 / (d.y == 0 ? 1e-12 : d.y), 1 / (d.z == 0 ? 1e-12 : d.z)}; while (n) { const N& q = nd[st[--n]]; D a = (q.lo.x - o.x) * iv.x, b = (q.hi.x - o.x) * iv.x, lo = min(a, b), hi = max(a, b); a = (q.lo.y - o.y) * iv.y, b = (q.hi.y - o.y) * iv.y, lo = max(lo, min(a, b)), hi = min(hi, max(a, b)); a = (q.lo.z - o.z) * iv.z, b = (q.hi.z - o.z) * iv.z, lo = max(lo, min(a, b)), hi = min(hi, max(a, b)); if (hi < max(lo, 0.0) || lo > best) continue; if (q.n) for (int i = q.a; i < q.a + q.n; i++) { auto& p = t[id[i]]; V e1 = p[1] - p[0], e2 = p[2] - p[0], h = cross(d, e2); D de = dot(e1, h); if (fabs(de) < 1e-12) continue; D f = 1 / de; V s = o - p[0]; D u = f * dot(s, h); if (u < 0 || u > 1) continue; V g = cross(s, e1); D v = f * dot(d, g); if (v < 0 || u + v > 1) continue; D r = f * dot(e2, g); if (r > 1e-4 && r < best) best = r; } else st[n++] = q.l, st[n++] = q.r; } return best; } };
static vector<float> bodyAO; // 体の点(もとの番号)の、かげ
static void occlude() {
  const int R = 72; vector<V> dirs; for (int i = 0; i < R; i++) { D u = (i + 0.5) / R, a = i * 2.399963; D r = sqrt(u); dirs.push_back({r * cos(a), r * sin(a), sqrt(1 - u)}); }
  vector<vector<D>> acc; for (auto& c : out) acc.emplace_back(c.xa.size(), 0.0); vector<D> bo(NV, 0);
  for (int s = 0; s < 2; s++) {
    Bvh b; for (auto& c : out) { auto& x = s ? c.xb : c.xa; for (auto& q : c.m.t) b.t.push_back({x[q[0]], x[q[1]], x[q[2]]}); } vector<V> bx(NV), bn(NV); auto& ps = pose[s ? 6 : 0]; for (int i = 0; i < NV; i++) for (int k = 0; k < 4; k++) if (bW[i][k] > 0) bx[i] += ps[bJ[i][k]].at(bP[i]) * bW[i][k], bn[i] += ps[bJ[i][k]].dir(bN[i]) * bW[i][k];
    for (int i = 0; i < NT; i++) if (!hid[i]) b.t.push_back({bx[bT[i][0]], bx[bT[i][1]], bx[bT[i][2]]}); b.build();
    auto one = [&](V p, V n) { V a = unit(fabs(n.x) < 0.9 ? cross(n, {1, 0, 0}) : cross(n, {0, 1, 0})), e = cross(n, a); D o = 0; p += n * 0.12; for (auto& d : dirs) { D t = b.hit(p, a * d.x + e * d.y + n * d.z, 45); o += t >= 45 ? 1 : 0.55 * pow(t / 45, 0.6); } return o / R; };
    for (size_t k = 0; k < out.size(); k++) { auto& x = s ? out[k].xb : out[k].xa; auto n = normals(x, out[k].m.t);
#pragma omp parallel for schedule(dynamic, 128)
      for (size_t i = 0; i < x.size(); i++) acc[k][i] += one(x[i], n[i]) * 0.5; }
#pragma omp parallel for schedule(dynamic, 128)
    for (int i = 0; i < NV; i++) bo[i] += one(bx[i], unit(bn[i])) * 0.5;
  }
  for (size_t k = 0; k < out.size(); k++) { auto R2 = rings(acc[k].size(), out[k].m.t); auto q = acc[k]; for (int it = 0; it < 2; it++) { auto p = q; for (size_t i = 0; i < q.size(); i++) { D s = p[i] * 2, w = 2; for (int j : R2[i]) if (fabs(p[j] - p[i]) < (out[k].name == "jersey" || out[k].name == "pocket" || out[k].name == "shoe" ? 0.35 : 2.0)) s += p[j], w++; q[i] = s / w; } } for (size_t i = 0; i < q.size(); i++) out[k].ao[i] *= clampd(q[i], 0, 1); }
  for (D v : bo) bodyAO.push_back((float)clampd(v, 0, 1));
}

// ゴムの入った口(ok が真の点)を、肌へぴったり寄せる。wd: 寄せる幅(cm) tg: 肌からの距離
static void snug(Cloth& c, D wd, D tg, const function<bool(int)>& ok) {
  for (int s = 0; s < 2; s++) { auto& x = s ? c.xb : c.xa; auto& P = FP[s ? 6 : 0]; auto N = normals(P, F.t); auto R = rings(x.size(), c.m.t); auto cv = c.cv; vector<V> d(x.size());
    for (size_t i = 0; i < x.size(); i++) { if (!ok((int)i) || c.edge[i] > wd) continue; V n; D sd = bodyDist(x[i], cv[i], P, N, &n); if (sd > tg) d[i] = n * ((tg - sd) * sst(wd, wd * 0.45, c.edge[i])); }
    for (int it = 0; it < 3; it++) { auto q = d; for (size_t i = 0; i < d.size(); i++) { V a; for (int r : R[i]) a += q[r]; d[i] = mix(q[i], a * (1.0 / R[i].size()), 0.5); } } for (size_t i = 0; i < d.size(); i++) x[i] += d[i]; }
}
// 下に着た布(lo)が、上の布(up)を突きぬけないように、gap だけ内側へ押しこむ。ok: 直してよい点
static void under(Cloth& lo, const Cloth& up, D gap, const function<bool(int)>& ok) {
  int cnt = 0; for (int s = 0; s < 2; s++) { auto& x = s ? lo.xb : lo.xa; auto& y = s ? up.xb : up.xa; auto N = normals(y, up.m.t); auto R = rings(x.size(), lo.m.t); vector<V> d(x.size());
    for (size_t i = 0; i < x.size(); i++) { if (!ok((int)i)) continue; D b = 9; int j = -1; for (size_t k = 0; k < y.size(); k++) { D l = dot(y[k] - x[i], y[k] - x[i]); if (l < b) b = l, j = (int)k; } if (j < 0 || b > 1.6) continue; D sd = dot(x[i] - y[j], N[j]); if (sd > -gap) d[i] = N[j] * (-gap - sd), cnt++; }
    for (int it = 0; it < 3; it++) { auto q = d; for (size_t i = 0; i < d.size(); i++) { V a; for (int r : R[i]) a += q[r]; a = a * (1.0 / R[i].size()); if (len(a) > len(q[i])) d[i] = a; } } for (size_t i = 0; i < d.size(); i++) x[i] += d[i]; }
  fprintf(stderr, "%s under %s: %d points\n", lo.name.c_str(), up.name.c_str(), cnt);
}

static void makeAll() {
  for (int s = 0; s < 2; s++) { string a = s ? "R_" : "L_"; SH[s] = bone[bi(a + "UpperArm")], EL[s] = bone[bi(a + "Forearm")], WR[s] = bone[bi(a + "Hand")], UD[s] = unit(EL[s] - SH[s]), FD[s] = unit(WR[s] - EL[s]); for (int i = 0; i < NB; i++) { auto& n = bName[i]; if (n.rfind(a, 0)) continue; auto has = [&](const char* q) { return n.find(q) != string::npos; }; if (has("UpperArm") || has("Forearm") || has("Hand") || has("Finger")) armB[s].push_back(i); if (has("Hand") || has("Finger")) handB[s].push_back(i); if (has("Calf") || has("Foot") || has("Toe")) legB[s].push_back(i); if (has("Finger") && n.size() > a.size() + 7) midB.push_back(i); } }
  for (int s = 0; s < 2; s++) { FT0[s] = bone[bi(s ? "R_Foot" : "L_Foot")]; V t = bone[bi(s ? "R_Toe0" : "L_Toe0")] - FT0[s]; t.z = 0; FTD[s] = unit(t); } Cloth sh[2] = {shoe(0), shoe(1)};
  Grid g(F.p, F.t, 1.6); auto sideOf = [](V p) { return p.x > 0 ? 0 : 1; };
  { Cloth c = cut("shorts", g, 0.85, fShorts); c.easeIt = 40, c.easeLim = 0.66; for (size_t i = 0; i < c.h.size(); i++) { V p = c.m.p[i]; c.h[i] = 0.17 + fill(p); } for (auto& p : c.part) p = SHORTS; taut(c, 260, 0.6); for (size_t i = 0; i < c.h.size(); i++) { D z = c.q0[i].z; c.slackU[i] = 0.93, c.slackV[i] = 0.965; c.grip[i] = z < 59 ? 0.05 : z > 98 ? 0.05 : 0.0008; } drape(c, [](Sim& s) { s.bend = 0.12, s.comp = 0.22, s.mu = 0.2; s.grav = {0, -300, 0}; }); snug(c, 4.5, 0.17, [&](int i) { return c.q0[i].z < 75; }); out.push_back(c); }
  { Cloth c = cut("socks", g, 0.75, fSockCut); for (auto& h : c.h) h = 0.13; for (auto& p : c.part) p = SOCK; taut(c, 20, 0.4); for (size_t i = 0; i < c.h.size(); i++) c.slackU[i] = 0.95, c.slackV[i] = c.q0[i].z < 17 ? 1.05 : 0.99, c.grip[i] = c.q0[i].z > 25 || (c.q0[i].z < 15 && c.edge[i] < 1.0) ? 0.05 : 0.0008; drape(c, [](Sim& s) { s.bend = 0.05, s.comp = 0.4; }, 60); snug(c, 3.0, 0.13, [&](int i) { return c.q0[i].z > 20; }); for (int s = 0; s < 2; s++) under(c, sh[s], 0.30, [&](int i) { return sideOf(c.q0[i]) == s && c.q0[i].z < 14; }); out.push_back(c); }
  { Cloth c = cut("covers", g, 0.75, fCover); for (auto& h : c.h) h = 0.11; for (auto& p : c.part) p = COVER; taut(c, 20, 0.4); for (size_t i = 0; i < c.h.size(); i++) { int s = sideOf(c.q0[i]); D t = armT(c.q0[i], s), w = wristT(c.q0[i], s); c.slackU[i] = 0.97, c.slackV[i] = 1.03, c.grip[i] = t < 20.5 || w > -1 ? 0.05 : 0.0006; } drape(c, [&](Sim& s) { s.bend = 0.05, s.comp = 0.45; s.axisF = [&](int i) { V p = s.c.q0[i]; int k = sideOf(p); return armT(p, k) < 28 ? UD[k] : FD[k]; }; }, 60); snug(c, 2.5, 0.11, [](int) { return true; }); out.push_back(c); }
  Cloth jr; { Cloth c = cut("jersey", g, 0.85, fJersey); c.easeIt = 60, c.easeLim = 0.72; for (size_t i = 0; i < c.h.size(); i++) { D a; armSide(c.w[i], a); V p = c.m.p[i]; c.part[i] = a > 0.5 && armT(p, sideOf(p)) > 2 ? SLEEVE : collarZ(p) - p.z < 3.0 && fabs(p.x) < 11 ? COLLAR : JERSEY; c.h[i] = p.z < 106 ? 0.46 + 1.1 * fill(p) : 0.30; } taut(c, 90, 0.5);
    for (size_t i = 0; i < c.h.size(); i++) { V p = c.q0[i]; D z = p.z; bool sl = c.part[i] == SLEEVE; D low = 1 - sst(95, 112, z), ht = z - hemZ(p); D ar; armSide(c.w[i], ar); D sv = sst(0.35, 0.95, ar); c.slackU[i] = sl ? 0.985 : ht < 2.2 ? 0.91 : 0.985 + 0.03 * low, c.slackV[i] = 1.0 + 0.03 * low * (1 - sv) + 0.03 * sv; c.grip[i] = c.part[i] == COLLAR ? 0.04 : !sl && ht < 2.0 ? 0.03 : sl && c.edge[i] < 1.5 ? 0.02 : 0.0004; }
    drape(c, [&](Sim& s) { s.bend = 0.06, s.comp = 0.5, s.mu = 0.3; s.axisF = [&](int i) { D a; int k = armSide(s.c.w[i], a); return unit(mix({0, 0, -1}, UD[k], sst(0.2, 0.9, a))); }; }, 140); snug(c, 3.0, 0.50, [&](int i) { return c.part[i] == SLEEVE; }); jr = c; }
  for (auto& c : out) { if (c.name == "covers") under(c, jr, 0.34, [&](int i) { return armT(c.q0[i], sideOf(c.q0[i])) < 23.5; }); if (c.name == "shorts") under(c, jr, 0.30, [&](int i) { return c.q0[i].z > 88; }); }
  Cloth pk = pockets(jr); rim(jr, 0.24, 0.9); rim(pk, 0.12, 0.8, [&](int i) { return pk.edge[i] < 0.06; }, [&](int i) { return sst(0.2, 1.6, 19.5 - fabs(pk.q0[i].x)); }); rest(jr), rest(pk);
  for (auto& c : out) rim(c, c.name == "shorts" ? 0.13 : 0.10, 0.8), rest(c); out.push_back(jr), out.push_back(pk);
  { Cloth c = cut("gloves", g, 0.55, fGlove); for (size_t i = 0; i < c.h.size(); i++) c.h[i] = 0.10 + 0.16 * sst(-0.2, -2.0, wristT(c.m.p[i], sideOf(c.m.p[i]))), c.part[i] = GLOVE; c.w.clear(); weightsFromBody(c, g); top4(c.w); auto N = normals(c.m.p, c.m.t); for (size_t i = 0; i < N.size(); i++) c.m.p[i] += N[i] * c.h[i]; c.edge = edgeDist(c.m); c.q0.clear();
    for (V p : c.m.p) { int s = sideOf(p); string a = s ? "R_" : "L_"; V al = unit(bone[bi(a + "Finger2")] - WR[s]), ac = bone[bi(a + "Finger4")] - bone[bi(a + "Finger1")]; ac = unit(ac - al * dot(ac, al)); V nn = cross(al, ac), e = p - WR[s]; if (nn.z + nn.x * (s ? -1 : 1) < 0) nn = nn * -1; /* 手の甲の側が + */ c.q0.push_back({dot(e, ac), dot(e, al), dot(e, nn)}); }
    c.xa = lbs(c.m.p, c.w, pose[0]), c.xb = lbs(c.m.p, c.w, pose[6]); rim(c, 0.10, 0.5); rest(c); c.B = c.A; out.push_back(c); }
  for (int s = 0; s < 2; s++) { Cloth c = sh[s]; rim(c, 0.30, 1.6, [&](int i) { return c.part[i] == SHOE && c.q0[i].z > 4; }); rest(c); out.push_back(c); }
  hideBody(), occlude();
}

static void save(const char* path) {
  vector<int16_t> Q, A, B; vector<uint8_t> J, W, X; vector<uint32_t> T; const D K = 150; int base = 0; auto q16 = [&](D v) { return (int16_t)clampd(round(v * K), -32767, 32767); };
  for (auto& c : out) {
    // 同じ所の点が続くように、面を並べかえる(絵を描く装置の中のためる場所に合う・小さくまとまる)
    vector<int> ord(c.m.t.size()); iota(ord.begin(), ord.end(), 0); auto key = [&](int i) { V p = (c.A[c.m.t[i][0]] + c.A[c.m.t[i][1]] + c.A[c.m.t[i][2]]) * (1 / 3.0); auto sp = [](uint32_t v) { uint64_t x = v & 1023; x = (x | x << 16) & 0x30000ff; x = (x | x << 8) & 0x300f00f; x = (x | x << 4) & 0x30c30c3; return (x | x << 2) & 0x9249249; }; return sp((uint32_t)((p.x + 80) * 2)) | sp((uint32_t)((p.y + 40) * 2)) << 1 | sp((uint32_t)((p.z + 5) * 2)) << 2; }; vector<uint64_t> ks(ord.size()); for (size_t i = 0; i < ks.size(); i++) ks[i] = key((int)i); stable_sort(ord.begin(), ord.end(), [&](int a, int b) { return ks[a] < ks[b]; });
    vector<int> id(c.A.size(), -1), nw; for (int f : ord) for (int v : c.m.t[f]) { if (id[v] < 0) id[v] = (int)nw.size(), nw.push_back(v); T.push_back((uint32_t)(base + id[v])); }
    for (int v : nw) { V q = c.q0[v], a = c.A[v], b = c.B[v]; for (D k : {q.x, q.y, q.z}) Q.push_back(q16(k)); for (D k : {a.x, a.y, a.z}) A.push_back(q16(k)); for (D k : {b.x, b.y, b.z}) B.push_back(q16(k)); int n = 0; int jj[4] = {0, 0, 0, 0}, ww[4] = {0, 0, 0, 0}; for (int k = 0; k < NB; k++) if (c.w[v][k] > 0 && n < 4) jj[n] = k, ww[n++] = (int)lround(c.w[v][k] * 255); int s = ww[0] + ww[1] + ww[2] + ww[3]; ww[max_element(ww, ww + 4) - ww] += 255 - s; for (int k = 0; k < 4; k++) J.push_back((uint8_t)jj[k]), W.push_back((uint8_t)ww[k]);
      X.push_back((uint8_t)c.part[v]), X.push_back((uint8_t)clampd(round(c.edge[v] * 20), 0, 255)), X.push_back((uint8_t)clampd(round(c.ao[v] * 255), 0, 255)), X.push_back((uint8_t)clampd(round((c.str[v] - 0.5) * 200), 0, 255)); }
    base += (int)nw.size();
  }
  vector<uint8_t> M; for (D v : cov) M.push_back((uint8_t)(int8_t)clampd(round(v * 20), -127, 127)); vector<uint8_t> bo; for (float v : bodyAO) bo.push_back((uint8_t)lround(v * 255));
  FILE* f = fopen(path, "wb"); uint32_t h[6] = {0x31524557, (uint32_t)base, (uint32_t)T.size(), (uint32_t)NT, (uint32_t)NV, (uint32_t)K}; fwrite(h, 4, 6, f); auto wr = [&](const void* p, size_t n) { fwrite(p, 1, n, f); static const char z[4] = {}; fwrite(z, 1, (4 - n % 4) % 4, f); };
  // 前の点との差にして書く(小さくまとまる)
  auto de = [](vector<int16_t>& v) { for (size_t i = v.size(); i-- > 3;) v[i] = (int16_t)(v[i] - v[i - 3]); }; vector<int16_t> dB = B, dA = A; for (size_t i = 0; i < B.size(); i++) dB[i] = (int16_t)(B[i] - A[i]); de(Q), de(dA); auto sp = [&](vector<int16_t>& v) { vector<uint8_t> o; for (int c = 0; c < 3; c++) for (int s = 0; s < 2; s++) for (size_t i = c; i < v.size(); i += 3) { uint16_t z = (uint16_t)((v[i] << 1) ^ (v[i] >> 15)); o.push_back((uint8_t)(s ? z >> 8 : z & 255)); } wr(o.data(), o.size()); }; sp(Q), sp(dA), sp(dB);
  auto pl = [&](vector<uint8_t>& v, int n) { vector<uint8_t> o; for (int c = 0; c < n; c++) for (size_t i = c; i < v.size(); i += n) o.push_back(v[i]); wr(o.data(), o.size()); }; pl(J, 4), pl(W, 4), pl(X, 4);
  { vector<uint8_t> lo, hi; uint32_t top = 0; for (auto t : T) { uint32_t d = top - t; if (t == top) top++; lo.push_back(d & 255), hi.push_back(d >> 8); } wr(lo.data(), lo.size()), wr(hi.data(), hi.size()); } wr(M.data(), M.size()), wr(bo.data(), bo.size()); fclose(f); fprintf(stderr, "saved: %d points %zu faces\n", base, T.size() / 3);
}
