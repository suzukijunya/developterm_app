// 効果音。全部その場で計算して作る(音のファイルは使わない)。番号の順は js/kart/audio.js の SND と同じ
#pragma once
#include "base.h"
#include <vector>
enum Snd {
  SN_COUNT, SN_GO, SN_HOP, SN_LAND, SN_SPLASH, SN_TURBO1, SN_TURBO2, SN_TURBO3, SN_BOOST, SN_PAD, SN_COIN, SN_BOX, SN_TICK, SN_ITEM, SN_THROW, SN_HIT, SN_WALL, SN_BUMP, SN_TRICK, SN_CRASH,
  SN_FALL, SN_RESCUE, SN_LAP, SN_FINAL, SN_WIN, SN_GOAL, SN_WARN, SN_BOOM, SN_CHARGE1, SN_CHARGE2, SN_CHARGE3, SN_BLOCK, SN_GUST, SN_BELL, SN_STALL, SN_UP, SN_DOWN, SN_THUNDER, SN_UI, SN_OK, SN_BACK, SN_FIRE, SN_ICE,
  SL_RAIN, SL_WIND, SL_TYRE, SL_SKID, SL_WHEEL, SL_CHAIN, SL_CROWD, SL_WATER, SL_TRAIN, SL_STAR, SN_N
};
// k 番の音を作る。左右の音を順に入れた列(L0 R0 L1 R1 …)
void makeSound(int k, F sr, std::vector<F>& out);
