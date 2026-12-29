// 1コマぶんの絵の中身: 骨の姿勢・部品の置き場所・動く明かり
#pragma once
#include "sim.h"
#include "parts.h"

enum Bn { BN_PEL, BN_SP, BN_SP1, BN_SP2, BN_NECK, BN_HEAD, BN_THI, BN_CALF = BN_THI + 2, BN_FOOT = BN_CALF + 2, BN_TOE = BN_FOOT + 2, BN_UARM = BN_TOE + 2, BN_FARM = BN_UARM + 2, BN_HAND = BN_FARM + 2, BN_N = BN_HAND + 2 }; // +0 左 / +1 右
const int MAXJ = 96, NRIG = 16, NCP = 6; // NCP: 観客の姿勢の数
struct Rig {
  int n = 0, par[MAXJ], ord[MAXJ], bone[BN_N], fing[2][5][3];
  M4 rest[MAXJ], ibm[MAXJ], loc[MAXJ];
  F sc = .0097f;
  void done();
};
struct PoseS { // 選手ごとの、なめらかに変わる値
  F tuck = 0, foot[2] = {0, 0}, stand = 0, gl = 0, cheer = 0, ck = 0, lastCrank = 0, headY = 0, arm = 0, sway = 0, sq = 0, flail = 0, turn = 0, fd = 0; bool init = false;
};
struct Look { int a, b, glow, umb; F sc; int cheer; bool kit; }; // kit: 自転車用のジャージの選手
extern const Look LOOKS[NR];
struct CInst { F x, y, z, yaw, row, sc; uint8_t a[4], b[4]; }; // 観客1人(a: 上着の色 / b: 下の色。a[3], b[3] は塗る強さ)
struct CW { V3 p; F yaw, sc; int rig, pose, umb; uint8_t a[4], b[4]; bool vinyl; };
struct DLight { V3 p; F r; V3 c; F in; V3 d; F out; };
struct Draw { int part, first, count; };
struct CDraw { int rig, first, near_, count; }; // near_: はじめの near_ 人は、路面の映り込みにも描く

struct Scene {
  Rig rig[NRIG];            // 0〜7 選手 / 8〜 観客
  PoseS ps[NR];
  std::vector<F> bones;     // 行 × MAXJ × 12。0〜7 行: 選手。そのあと: 観客の姿勢
  std::vector<std::pair<int, Inst>> tmp;
  std::vector<Inst> inst; std::vector<Draw> draws; int nSolid = 0;
  std::vector<CInst> cinst; std::vector<CDraw> cdraws;
  std::vector<CW> crowd; M4 hand[(NRIG - 8) * NCP];
  std::vector<F> pv;        // 粒: x y z 大きさ / vx vy vz 種類 / r g b a
  M4 bw[NR]; F fade[NR] = {}; bool vis[NR];
  DLight li[14]; int nl = 0;
  F bk[NR][5];
  F view[64], hud[64], rc[NR][16];
  F t = 0;
  V3 pn{0, 1, 0}; F open_ = 1; bool warm = false;
  bool bikes = true;        // 選手と自転車も、こちらの部品で描くか(本物の街とマグマでは、画面側のモデルに置き場所だけを渡す)
  F body[NR][28] = {};      // 選手ごとの、体の行列(12)と、姿勢の値
  void initCrowd(const Track& t, const std::vector<F>& c);
  void frame(Sim& S, F dt);
  void bike(Sim& S, int i, F dt);
  void put(int part, const M4& m, int a, int b, V3 glow = V3(), F x = 0);
  void pose(Sim& S, int i, const M4& W, F dt);
  void people(Sim& S);
  void light(V3 p, F r, V3 c, V3 d = V3(), F in = 0, F out = 0);
};
V3 hexc(int c); // sRGB → 光の量
