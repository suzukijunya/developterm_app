// 材質の絵(16層)と、雨つぶの波紋を、計算で作る
#pragma once
#include "base.h"
const int TEX_N = 16;
extern const F TEX_M[TEX_N];   // 1枚が何 m ぶんか
void texInit(int size);        // 下ごしらえ(乱れの表)
// A: 色(sRGB)+高さ / B: 法線 xy・ざらつき・くぼみの暗さ
void texLayer(int layer, uint8_t* A, uint8_t* B);
void texAvg(const uint8_t* A, F out[3]);           // 平均の色(光の計算に使う)
void ripples(uint8_t* out, int size, int frames);  // 波紋の傾き(RG)
