#pragma once
#include "track.h"
// 雨の夜のネオン街「雨あかり市」
void courseNeon(Track& t);
bool buildCourse(Track& t, int id);
// 区間(制御点の番号)。街を建てるときと、音・霧の変化に使う
enum Zone { Z_MAIN, Z_ARCADE, Z_ALLEY, Z_CLIMB, Z_DECK, Z_JUMP, Z_FLOOD, Z_UNDER, Z_PIN };
Zone zoneAt(const Track& t, F s);
// 3D の光の格子の大きさ(画面側の GLSL と、焼く道具の両方が使う)
const float SHG_X = -178, SHG_Y = -7.5f, SHG_Z = -190, SHG_DX = 3, SHG_DY = 2;
const int SHG_NX = 122, SHG_NY = 12, SHG_NZ = 124;
