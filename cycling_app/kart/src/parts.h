// 動く物の形(自転車・ヘルメット・かさ・アイテム)と、1つずつの置き場所
#pragma once
#include "mesh.h"
enum PartId {
  PT_FRAME, PT_FORK = PT_FRAME + 5, PT_WHEEL = PT_FORK + 5, PT_SPOKE = PT_WHEEL + 5, PT_CRANK = PT_SPOKE + 5, PT_PEDAL, PT_HELMET, PT_ROD, PT_CANOPY, PT_COIN, PT_CONE, PT_BOTTLE, PT_FIRE, PT_COMET, PT_BOXIN, PT_BUBBLE, PT_GLASS,
  PT_SOLID_N, // ここから下は、すける物(あとで重ねる)
  PT_BLUR = PT_SOLID_N, PT_BOX, PT_FOAM, PT_RING, PT_SHELL, PT_VINYL, PT_N
};
struct Range { int first, count; };
struct Inst { F m[12]; uint8_t a[4], b[4]; F glow[3], x; }; // 行ごとの 3×4 / 色1 / 色2 / 光の色 / そのほか
static_assert(sizeof(Inst) == 72, "Inst");
void buildParts(MB& m, Range* r);
// ロードバイクの寸法(m)。z が前、y が上、x が左
const V3 BK_R(0, .335f, -.44f), BK_F(0, .335f, .545f), BK_BB(0, .272f, -.035f), BK_SAD(0, .884f, -.212f), BK_HEAD0(0, .652f, .372f), BK_HEAD1(0, .80f, .327f);
const F BK_CR = .1725f;
