#pragma once
#include "courses.h"
#include "mesh.h"
struct Lot { V3 c, u; F a, b, h; };  // 建物の足もとの四角(中心・横の向き・横の半分・奥の半分)と高さ
struct City {
  MB& m;
  const Track& t;
  Rng r{20261229};
  std::vector<Lot> lots;
  std::vector<V3> crowd;        // 見物の人が立つ所(向きは道のほう)
  std::vector<F> crowdYaw;
  struct Wall { Fr f; F W, H; };
  std::vector<Wall> walls;      // 建物の横の壁(あとで飾る)
  City(MB& a, const Track& b) : m(a), t(b) {}
  void build();
  // 部品(city_parts.cpp)
  Fr side(F s, int sd, F d, F y = -1e9f) const;
  Fr chord(F s0, F s1, int sd, F d) const;
  bool clash(const Lot& q, F gap) const;
  void floorWall(const Fr& f, const LMap& L, F W, F vb, F fh, F sill, F head, const std::vector<std::pair<F, F>>& win, Mat w, RGBA t, bool reveal = true);
  void window(const Fr& f, const LMap& L, F u0, F u1, F vb, F sill, F head, int panes, RGBA frame, int hex, F lum);
  void ac(const Fr& f, const LMap& L, F u, F v, F w);
  void pipe(const Fr& f, const LMap& L, F u, F v0, F v1, RGBA c);
  void vsign(const Fr& f, const LMap& L, F u, F v0, int id, F w0 = 0.14f, F lum = 1);
  void hsign(const Fr& f, const LMap& L, F u0, F u1, F v, int id, F w = 0.2f, F lum = 1);
  void lantern(V3 p, int id, F yaw, F sc = 1);
  void lamp(const Fr& f, F H, F arm, int hex, F lum);
  void vending(const Fr& f, F u, int id);
  void shop(const Fr& f, const LMap& L, F W, F H, F dp, int kind);
  void bldgA(const Fr& f, F W, F D, int n, int shopKind);   // 雑居ビル
  void bldgB(const Fr& f, F W, F D, int n);                 // 事務所のビル(ガラス)
  void bldgC(const Fr& f, F W, F D, int n, int shopKind);   // 古い店(木・しっくい)
  void bldgF(const Fr& f, F W, F D, int n);                 // 集合住宅
  void sides(const Fr& f, F W, F D, F H, Mat w, RGBA t);
  void roofTop(const Fr& f, F W, F D, F H, int kind);
  void farBox(V3 c, F yaw, F W, F D, F H, int seed);
  // 街ぜんたい(city.cpp)
  void roads(); void marks(); void walks(); void barriers(); void deck(); void tunnel(); void arcade(); void water(); void rows(); void fill(); void props(); void gantry(); void landmarks();
  // レースの飾り(city_event.cpp)
  void event(); void ramps(); void pads(); void wallDeco();
  void ledLine(int i0, int i1, int sd, F d, F y0, F y1, int hex, F lum, F bake);
  void tower(const Fr& f, F H, F tilt, int hex, F bake);
};
