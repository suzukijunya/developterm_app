// コースの形。中心線の点の列(約1mごと)+ 道の外の地形(高さの格子)+ 仕掛けの置き場所
#pragma once
#include "base.h"

// 路面の種類
enum { SF_ROAD, SF_TILE, SF_STONE, SF_DECK, SF_FLOOD, SF_TUNNEL, SF_WALK, SF_WOOD, SF_WATER, SF_VOID };
// ぬれた道 / 商店街のタイル / 横丁の石だたみ / 高架 / 水びたし / 地下 / 歩道 / 板 / 深い水 / なにもない
// 中心線の点の印
enum {
  FL_WALL_L = 1, FL_WALL_R = 2,   // 道のふちの外に壁(すり抜けない)
  FL_BRIDGE = 4,                  // 高架(下に地面がある)
  FL_GAP = 8,                     // 道がない(飛びこえる)
  FL_TUNNEL = 16,                 // 地下道の中
  FL_ROOF = 32,                   // 屋根の下(雨が入らない)
  FL_FLOOD = 64,                  // 水びたし
  FL_KEEP = 128,                  // 仕掛け(台・板・箱)を置かず、飛びこえもしない所(踏切・高架の下・大ジャンプの前後など)
  FL_WALK = 256,                  // 横断歩道: 仕掛けは置かない(上を飛びこえるのはよい)
};
struct CP { F x, z, y, hw, bank; };              // 制御点(bank: 横の傾き。右へ下がるのが + 度)
struct Span { F a, b; int fl; int surf; F ml, mr; }; // 制御点の番号 a〜b に、印・路面・道のふちから壁までの幅(左・右)をつける
struct Smp {
  V3 p, t, r, n;     // 位置・進む向き・右・上(傾きこみ)
  F hw, k, line;     // 道の半分の幅・曲がり具合(右が + 1/m)・走りやすい線の横の位置
  F ml, mr;          // 道のふちから、壁か、走れる所のはしまで(m)
  int fl, surf;
};
const F FLY_G = 12.5f;      // ジャンプ台から飛んでいる間の重さ(技を決める間があるように、ふだんより軽い)
struct Ramp { F s0, s1, d0, d1, h; int kind; }; // kind 0: ジャンプ台 / 1: 空を飛ぶ台
struct Pad { F s, d, hl, hw; };                 // ダッシュ板
struct Spot { F s, d, h; V3 p; F t; };          // アイテムの箱・コイン(t: 次に出るまでの秒)
struct Solid { F x, z, r; };                    // 木や柱(丸い当たり)
struct Haz { int kind; F s, d0, d1, w, ph; V3 p; F yaw; F t; int st; }; // 動くじゃま物
struct Prop { int type; V3 p; F yaw, sc, a, b; };

struct Ground { F h = -99; V3 n{0, 1, 0}; int surf = SF_VOID; bool road = false; };

struct Track {
  // 中心線
  std::vector<Smp> s;
  int n = 0;
  F len = 0, ds = 1;
  bool loop = true;
  int laps = 3;
  F startS = 0;                 // スタートの線
  F goalS = 0;                  // ゴールの線(行って終わりのコースだけ。輪のコースは、スタートの線を laps 回通る)
  bool dry = false;             // 雨のふらないコース
  F aiK = 1;                    // 相手の速さ(コースごと)
  bool far_ = false;            // 長いコース: 相手との差を、強めにつめる
  std::vector<F> lineK;         // 走りやすい線の曲がり具合(1/m。行って終わりのコースだけ)
  int nBlock = 0, seed = 1;     // 仕掛けを並べる区切りの数
  std::vector<F> cpS;           // 制御点の番号 → s
  // 地形
  int gw = 0, gh = 0;
  F gx = 0, gz = 0, gc = 2;     // 左上と、ます目の大きさ
  std::vector<F> T;             // 高さ
  std::vector<F> Td;            // いちばん近い道のふちまでの距離(飾りを置くときに使う)
  F water = -100;               // 水の面の高さ
  int offSurf = SF_WALK;
  // 仕掛け
  std::vector<Ramp> ramps;
  std::vector<Pad> pads;
  std::vector<Spot> boxes, coins;
  std::vector<Solid> solids;
  std::vector<Haz> haz;
  std::vector<Prop> props;
  std::vector<std::vector<int>> cell; // solids を引くための升
  int cw = 0, ch = 0;

  int wrap(int i) const { return loop ? ((i % n) + n) % n : (i < 0 ? 0 : i >= n ? n - 1 : i); }
  F wrapS(F a) const {
    if (!loop) return clampf(a, 0, len);
    a = std::fmod(a, len);
    return a < 0 ? a + len : a;
  }
  // b - a(輪になっていることを考えた差。-len/2〜len/2)
  F diff(F a, F b) const {
    F d = b - a;
    if (loop) d -= std::floor(d / len + 0.5f) * len;
    return d;
  }
  const Smp& at(F ss) const { return s[wrap((int)(ss / ds + 0.5f))]; }
  F u2s(F u) const; // 制御点の番号(小数)→ s
  V3 pos(F ss, F d, F h = 0) const;
  F arcH(const Ramp& r, F d, F x, F v, F vy) const; // 台から飛んだ人の胸が通る高さ(コインを並べるため)
  F yawAt(F ss) const;
  F lineAt(F ss) const;
  void spline(const std::vector<CP>& cp, bool loop, F step);
  void spans(const std::vector<Span>& sp);
  void racingLine();
  // 行って終わりのコース(open.cpp): 画面側が渡した道の点から作る
  void openInit(int n, F ds, F start, F goal, int laps);
  void openSet(const F* in, int i0, int i1);
  void openWall(int i, F l, F r);
  void taper(int i0, int i1);
  void openLine(int i0, int i1);
  void openBlock(int b);
  void openSpots(int seed);
  // 壁から m だけ内側の、左と右の限り(道がそれより狭ければ、まん中)
  static F lo(const Smp& e, F m) { F a = -(e.hw + e.ml - m), b = e.hw + e.mr - m; return a <= b ? a : (a + b) * .5f; }
  static F hi(const Smp& e, F m) { F a = -(e.hw + e.ml - m), b = e.hw + e.mr - m; return a <= b ? b : (a + b) * .5f; }
  void edge(F ss, F m, F& l, F& h) const { // 道のり ss での左右の限り(点と点の間は、なめらかにつなぐ)
    F f = ss / ds; int i = (int)std::floor(f); F u = f - i;
    const Smp &a = s[wrap(i)], &b = s[wrap(i + 1)];
    l = lo(a, m) + (lo(b, m) - lo(a, m)) * u, h = hi(a, m) + (hi(b, m) - hi(a, m)) * u;
  }
  static F half(const Smp& e) { return e.hw + std::min(0.f, std::min(e.ml, e.mr)); } // 左右どちらへも走れる幅(まん中から)
  static F gapOf(const Smp& e) { return .38f + clampf(e.hw * .26f, .12f, .62f); } // 走りやすい線と、壁の間のすき間
  F lapLen() const { return loop ? len : (goalS - startS) / laps; } // 1周(1区間)の長さ
  F baseY(F ss, F d) const { return pos(ss, d).y - rampH(ss, d); }  // ジャンプ台をのぞいた、道の面の高さ
  void terrainAlloc(F x0, F z0, F x1, F z1, F cellSize);
  void terrainRoad(F (*natural)(F, F), F edge, F lo, F hi, F slope); // 地形を道に合わせる
  F terrain(F x, F z) const;
  F roadDist(F x, F z) const;
  V3 terrainN(F x, F z) const;
  void locate(V3 p, int hint, int win, int& i, F& ss, F& d) const;
  F rampH(F ss, F d, F* slope = nullptr, int* kind = nullptr) const;
  Ground ground(V3 p, int hint) const;
  void addSolid(F x, F z, F r) { solids.push_back({x, z, r}); }
  void buildCells();
};
