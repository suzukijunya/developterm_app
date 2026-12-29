// 街の形(三角形の集まり)を作る道具。1つの頂点は 28 バイト
#pragma once
#include "base.h"
#include "signs.h"

// 材質。絵は tex.cpp が作る(番号 = テクスチャの層。M_TEX_N より後ろは、絵を使わない物)
enum Mat : uint8_t {
  M_ASPHALT, M_WALK, M_CONC, M_PANEL, M_TILE, M_BRICK, M_PLASTER, M_GRANITE, M_METAL, M_SHUTTER, M_WOOD, M_ROOF, M_FLOOR, M_STONE, M_WTILE, M_DECK, M_TEX_N,
  M_PAINT = 32,   // ぬった面(色は頂点の色、a = ざらつき)
  M_WINDOW,       // 窓(奥に部屋が見える)。色 = 明かりの色、a = 明るさと乱数
  M_GLASS,        // 店の前のガラス(すけて、映る)
  M_EMIT,         // 光る面。色 × a
  M_SIGN,         // 看板の絵(光る)。a = 明るさ
  M_POSTER,       // 看板の絵(光らない)
  M_WATER,        // 水の面
  M_MARK,         // 道に描いた白い線など
  M_FAR,          // 遠くの建物(窓明かりは計算で描く)
  M_LEAF, M_CABLE, M_NEON,
  // 動く物(自転車・アイテム)だけが使う材質
  M_TINT,         // 1つめの色で塗る(つやのある塗装)
  M_TINTB,        // 2つめの色で塗る
  M_GLOW,         // 光る(物ごとの光の色)
  M_CARBON,       // カーボンの織り目 + つや
  M_CHROME,       // みがいた金属(色つき)
  M_RUBBER,       // ゴム・バーテープ
  M_HOLO,         // すける虹色のカプセル
  M_BLUR,         // 回る車輪のスポーク(すける)
};
struct Vtx {
  F x, y, z;
  int8_t nx, ny, nz;
  uint8_t m;
  int16_t u, v;       // 1/256 m(看板は 1/4 画素)
  uint16_t lu, lv;    // 光の地図の場所。65535 は「まわりの光(3D の格子)を使う」
  uint8_t r, g, b, a;
};
static_assert(sizeof(Vtx) == 28, "Vtx");
struct RGBA { uint8_t r = 255, g = 255, b = 255, a = 128; };
inline RGBA rgb(int hex, int a = 128) { return {(uint8_t)(hex >> 16), (uint8_t)(hex >> 8), (uint8_t)hex, (uint8_t)a}; }

// 面の光の地図の割り当て。平らな面の (a, b) m → 画素
struct LMap { F x = -1, y = 0, k = 0, l = 0, a0 = 0, b0 = 0; bool probe() const { return x < 0; } };
// 部品の座標: u 右 / v 上 / w 手前(道の側)
struct Fr {
  V3 o, u{1, 0, 0}, v{0, 1, 0}, w{0, 0, 1};
  V3 p(F a, F b, F c) const { return o + u * a + v * b + w * c; }
  Fr at(F a, F b, F c) const { Fr f = *this; f.o = p(a, b, c); return f; }
  // 右を向いた面 / 左を向いた面 / 上 / 下 / うしろ
  Fr right() const { Fr f; f.o = o, f.u = -w, f.v = v, f.w = u; return f; }
  Fr left() const { Fr f; f.o = o, f.u = w, f.v = v, f.w = -u; return f; }
  Fr top() const { Fr f; f.o = o, f.u = u, f.v = -w, f.w = v; return f; }
  Fr bottom() const { Fr f; f.o = o, f.u = u, f.v = w, f.w = -v; return f; }
  Fr back() const { Fr f; f.o = o, f.u = -u, f.v = v, f.w = -w; return f; }
};
// 光を出す四角(焼き込みの計算に使う)。e1 × e2 の向きに光る
struct Light { V3 p, e1, e2; F r, g, b; };
enum { TF_OWN = 1, TF_OCC = 2, TF_LIGHT = 4 }; // 光の地図を持つ / 光をさえぎる / Light に登録ずみの光る面

struct MB {
  static const int LMW = 2048;
  std::vector<Vtx> v;
  std::vector<uint32_t> ix;
  std::vector<uint8_t> tf;       // 三角形ごとの印
  std::vector<Light> lights;
  int lmh = 0;
  bool dry = false;
  // 光の地図の場所取り(同じくらいの高さの棚に並べる)
  struct Shelf { int y, h, x; };
  std::vector<Shelf> shelves;
  LMap alloc(F W, F H, F den, F a0 = 0, F b0 = 0);

  void quad(V3 a, V3 b, V3 c, V3 d, Mat m, RGBA t, F u0, F v0, F u1, F v1, const LMap& L, F la0, F lb0, F la1, F lb1, int fl);
  // f の面の上の四角(w だけ手前)。L が probe() なら 3D の格子の光、L=null なら自分の地図を持つ
  void rect(const Fr& f, F u0, F u1, F v0, F v1, F w, Mat m, RGBA t, const LMap* L = nullptr, int fl = TF_OCC, F den = 3);
  // 箱。faces: 1 前 / 2 右 / 4 左 / 8 上 / 16 下 / 32 うしろ
  void box(const Fr& f, F u0, F u1, F v0, F v1, F w0, F w1, Mat m, RGBA t, int faces = 31, const LMap* L = nullptr, int fl = TF_OCC, F den = 3);
  // 壁の飾りの面。光は、壁の (la, lb) の場所の物を使う
  void face(const Fr& g, F a0, F a1, F b0, F b1, F c, Mat m, RGBA t, const LMap& L, F la0, F la1, F lb0, F lb1, int fl);
  void sign(const Fr& f, F u0, F u1, F v0, F v1, F w, int id, F lum, F bake, bool lit = true, const LMap* L = nullptr, bool flip = false);
  void emit(const Fr& f, F u0, F u1, F v0, F v1, F w, int hex, F lum, F bake); // 光る四角
  void tube(const std::vector<V3>& p, F r, int sides, Mat m, RGBA t, int fl = 0, F taper = 1);
  void cyl(V3 a, V3 b, F r0, F r1, int sides, Mat m, RGBA t, int fl = TF_OCC, bool cap = true);
  uint32_t vert(V3 p, V3 n, Mat m, RGBA t, F u, F w);
  void tri(uint32_t a, uint32_t b, uint32_t c, int fl);
};
inline LMap shiftL(LMap L, F da, F db) { L.a0 -= da, L.b0 -= db; return L; } // f.at(da, db) の座標で使える形に
const LMap PROBE;
int signId(const char* name);
inline RGBA lumA(int hex, F lum) { return rgb(hex, (int)clampf(std::sqrt(lum / 60) * 255, 0, 255)); } // a → 明るさ (a/255)^2 × 60

// 描く単位(升ごとにまとめる)
struct Chunk { V3 lo, hi; int first, count; int kind; }; // kind 0: ふつう / 1: ガラス(あとで重ねる)
std::vector<Chunk> chunkify(MB& m, F cell);
