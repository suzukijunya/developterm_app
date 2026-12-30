#include "sound.h"
#include <algorithm>
// 音の部品
static uint32_t sd = 1;
static F wn() { sd = sd * 1664525u + 1013904223u; return (F)(int32_t)sd * (1.f / 2147483648.f); } // -1〜1 の雑音
static F ru() { return wn() * .5f + .5f; }
static F rr(F a, F b) { return a + (b - a) * ru(); }
struct Svf { // なめらかに動かせるフィルター(低い所 lp・まん中 bp・高い所 hp)
  F a = 0, b = 0, g = .1f, k = 1, lp = 0, bp = 0, hp = 0;
  void set(F f, F q, F sr) { g = std::tan(PI * std::min(f / sr, .46f)), k = 1 / q; }
  void in(F x) { F d = 1 / (1 + g * (g + k)); hp = (x - (g + k) * a - b) * d; bp = g * hp + a; a = g * hp + bp; lp = g * bp + b; b = g * bp + lp; }
};
struct Buf {
  F sr; int n; bool loop; std::vector<F> l, r;
  Buf(F s, F sec, bool lp = false) : sr(s), n((int)(s * sec)), loop(lp), l((size_t)n), r((size_t)n) {}
  void add(int i, F a, F b) { if (loop) i = ((i % n) + n) % n; if (i >= 0 && i < n) l[(size_t)i] += a, r[(size_t)i] += b; }
  // f(t, dt) を t0 から dur 秒足す
  template <class T> void mono(F t0, F dur, F pan, T f) {
    int i0 = (int)(t0 * sr), m = (int)(dur * sr);
    F gl = std::cos((pan + 1) * PI * .25f) * 1.414f, gr = std::sin((pan + 1) * PI * .25f) * 1.414f;
    for (int i = 0; i < m; i++) { F v = f((F)i / sr, 1 / sr); add(i0 + i, v * gl, v * gr); }
  }
};
static F ex(F t, F d) { return std::exp(-t / d); }                               // d 秒で 1/e
static F at(F t, F a) { return t < a ? t / a : 1; }                              // 立ち上がり
static F fadeEnd(F t, F dur, F w) { return clampf((dur - t) / w, 0, 1); }
static F tri(F p) { p -= std::floor(p); return p < .5f ? 4 * p - 1 : 3 - 4 * p; }
static F saw(F p, F dp) { p -= std::floor(p); F v = 2 * p - 1; if (p < dp) { F q = p / dp; v -= q + q - q * q - 1; } else if (p > 1 - dp) { F q = (p - 1) / dp; v -= q * q + q + q + 1; } return v; } // 角を丸めたのこぎり波
static F note(int m) { return 440 * std::pow(2.f, (m - 69) / 12.f); }
// 鈴(FM)
static void bell(Buf& b, F t0, F f, F amp, F dec, F pan = 0, F ratio = 1.4142f, F idx = 2.2f) {
  F p = 0, q = 0;
  b.mono(t0, dec * 6, pan, [&](F t, F dt) { q += f * ratio * dt, p += f * dt; return std::sin(TAU * p + std::sin(TAU * q) * idx * ex(t, dec * .45f)) * amp * at(t, .0015f) * ex(t, dec); });
}
// 金属(たくさんの、割り切れない高さの音)
static void metal(Buf& b, F t0, F f, F amp, F dec, F pan = 0) {
  static const F R[] = {1, 1.71f, 2.69f, 3.77f, 5.83f, 7.21f, 9.4f};
  for (int i = 0; i < 7; i++) { F fr = f * R[i] * rr(.985f, 1.015f), a = amp / (1 + i * .55f), d = dec / (1 + i * .5f), ph = ru(); b.mono(t0, d * 7, pan, [&](F t, F) { return std::sin(TAU * (fr * t + ph)) * a * at(t, .0006f) * ex(t, d); }); }
}
// 雑音を、高さの動くフィルターに通す(f0→f1)
static void sweepN(Buf& b, F t0, F dur, F f0, F f1, F q, F amp, F a, F d, F pan = 0, int kind = 1, F pw = 1) {
  Svf s;
  b.mono(t0, dur, pan, [&](F t, F) { F u = std::pow(t / dur, pw); s.set(f0 * std::pow(f1 / f0, u), q, b.sr), s.in(wn()); return (kind == 0 ? s.lp : kind == 1 ? s.bp : s.hp) * amp * at(t, a) * (t > a ? ex(t - a, d) : 1) * fadeEnd(t, dur, .02f); });
}
// どすん(高さの下がる低い音)
static void thump(Buf& b, F t0, F f0, F f1, F k, F amp, F dec) { F p = 0; b.mono(t0, dec * 6, 0, [&](F t, F dt) { p += (f1 + (f0 - f1) * ex(t, k)) * dt; return std::sin(TAU * p) * amp * at(t, .002f) * ex(t, dec); }); }
// 金管のような音(ずらしたのこぎり波3つ + 開いて閉じるフィルター)
static void brass(Buf& b, F t0, F dur, int m, F amp, F pan = 0) {
  F f = note(m), p[3] = {ru(), ru(), ru()}; Svf s;
  b.mono(t0, dur + .25f, pan, [&](F t, F dt) {
    F v = 0, vib = 1 + .006f * std::sin(TAU * 5.4f * t) * smooth(.15f, .45f, t);
    for (int i = 0; i < 3; i++) { F fr = f * vib * (1 + (i - 1) * .0045f); p[i] += fr * dt; v += saw(p[i], fr * dt); }
    s.set(std::min(9000.f, f * (1.6f + 5.5f * at(t, .035f) * (.45f + .55f * ex(t, .25f)))), .8f, b.sr), s.in(v * .33f);
    return s.lp * amp * at(t, .012f) * (t > dur ? ex(t - dur, .07f) : 1);
  });
}
// 水しぶき: ざばっという雑音 + 細かい水つぶ
static void splash(Buf& b, F t0, F amp, F size) {
  sweepN(b, t0, .5f * size, 2600, 700, .7f, amp * .9f, .008f, .11f * size, -.25f);
  sweepN(b, t0 + .012f, .55f * size, 3800, 900, .7f, amp * .8f, .012f, .13f * size, .25f);
  for (int i = 0; i < (int)(46 * size); i++) { F t = t0 + .03f + std::pow(ru(), 1.6f) * .55f * size, f = rr(700, 3600), d = rr(.004f, .016f), a = amp * rr(.05f, .22f), g = rr(.6f, 2.2f); F p = 0; b.mono(t, d * 6, rr(-.8f, .8f), [&](F u, F dt) { p += f * (1 + g * u / (d * 6)) * dt; return std::sin(TAU * p) * a * at(u, .001f) * ex(u, d); }); }
}
static void drop(Buf& b, F t, F f, F d, F a, F pan) { F ph = ru(); b.mono(t, d * 6, pan, [&](F u, F) { return std::sin(TAU * (f * u + ph)) * a * at(u, .0005f) * ex(u, d); }); }
// くり返しても切れ目の出ない雑音。mod(t) で大きさ、f(t) で高さを動かす
template <class T, class G> static void bed(Buf& b, F q, int kind, F amp, T fq, G mod) {
  int X = (int)(b.sr * .35f);
  for (int c = 0; c < 2; c++) {
    Svf s; std::vector<F> v((size_t)(b.n + X));
    for (int i = 0; i < b.n + X; i++) { F t = (F)(i % b.n) / b.sr; if (!(i & 15)) s.set(fq(t), q, b.sr); s.in(wn()); v[(size_t)i] = (kind == 0 ? s.lp : kind == 1 ? s.bp : s.hp) * amp * mod(t); }
    std::vector<F>& o = c ? b.r : b.l;
    for (int i = 0; i < b.n; i++) { F w = i < X ? (F)i / X : 1; o[(size_t)i] += i < X ? v[(size_t)i] * std::sqrt(w) + v[(size_t)(b.n + i)] * std::sqrt(1 - w) : v[(size_t)i]; }
  }
}

void makeSound(int k, F sr, std::vector<F>& out) {
  sd = 1234567u + (uint32_t)k * 7919u;
  F sec = 1; bool loop = k >= SL_RAIN;
  switch (k) {
    case SN_COUNT: sec = .5f; break; case SN_GO: sec = 1.3f; break; case SN_HOP: sec = .22f; break; case SN_LAND: sec = .6f; break; case SN_SPLASH: sec = 1.1f; break;
    case SN_TURBO1: case SN_TURBO2: case SN_TURBO3: sec = 1.0f; break; case SN_BOOST: sec = 1.2f; break; case SN_PAD: sec = .9f; break; case SN_COIN: sec = .7f; break; case SN_BOX: sec = 1.1f; break;
    case SN_TICK: sec = .07f; break; case SN_ITEM: sec = .9f; break; case SN_THROW: sec = .5f; break; case SN_HIT: sec = 1.3f; break; case SN_WALL: sec = .7f; break; case SN_BUMP: sec = .35f; break;
    case SN_TRICK: sec = .9f; break; case SN_CRASH: sec = 1.9f; break; case SN_FALL: sec = 1.1f; break; case SN_RESCUE: sec = 1.4f; break; case SN_LAP: sec = 1.2f; break; case SN_FINAL: sec = 2.2f; break;
    case SN_WIN: sec = 4.2f; break; case SN_GOAL: sec = 3.0f; break; case SN_WARN: sec = .32f; break; case SN_BOOM: sec = 1.9f; break; case SN_CHARGE1: case SN_CHARGE2: case SN_CHARGE3: sec = .5f; break;
    case SN_BLOCK: sec = .8f; break; case SN_GUST: sec = 2.0f; break; case SN_BELL: sec = 3.2f; break; case SN_STALL: sec = .9f; break; case SN_UP: case SN_DOWN: sec = .4f; break; case SN_THUNDER: sec = 6.0f; break;
    case SN_UI: sec = .08f; break; case SN_OK: sec = .7f; break; case SN_BACK: sec = .3f; break; case SN_FIRE: sec = .9f; break; case SN_ICE: sec = 1.4f; break;
    case SL_RAIN: sec = 5; break; case SL_WIND: sec = 6; break; case SL_TYRE: sec = 3; break; case SL_SKID: sec = 2; break; case SL_WHEEL: sec = 1; break; case SL_CHAIN: sec = 1.5f; break; case SL_CROWD: sec = 6; break; case SL_WATER: sec = 3; break;
    case SL_TRAIN: sec = 1.6f; break; case SL_STAR: sec = 2.4f; break;
  }
  Buf b(sr, sec, loop);
  F peak = .8f; // でき上がりのいちばん大きい所
  switch (k) {
    case SN_COUNT: {
      F f = note(74); b.mono(0, .4f, 0, [&](F t, F) { return (std::sin(TAU * f * t) + .35f * std::sin(TAU * f * 2 * t) * ex(t, .05f) + .2f * tri(f * t)) * at(t, .003f) * ex(t, .10f) * .8f; });
      sweepN(b, 0, .05f, 5000, 3000, 1, .25f, .001f, .008f); break;
    }
    case SN_GO:
      for (int m : {81, 85, 88}) { F f = note(m), pa = (m - 85) * .12f; b.mono(0, 1.25f, pa, [&](F t, F) { return (std::sin(TAU * f * t) + .3f * std::sin(TAU * f * 2.003f * t) + .25f * tri(f * .5f * t)) * at(t, .004f) * ex(t, .30f) * .4f; }); }
      sweepN(b, 0, .8f, 900, 6500, .9f, .35f, .02f, .22f), thump(b, 0, 190, 60, .03f, .6f, .10f); break;
    case SN_HOP: sweepN(b, 0, .16f, 700, 2400, 1.2f, .5f, .004f, .035f), thump(b, 0, 130, 230, .05f, .6f, .035f); break;
    case SN_LAND: thump(b, 0, 150, 52, .025f, 1.0f, .07f), sweepN(b, .004f, .32f, 2400, 600, .7f, .7f, .003f, .055f), metal(b, .006f, 900, .05f, .05f); break;
    case SN_SPLASH: splash(b, 0, 1, 1.35f), thump(b, 0, 120, 55, .04f, .5f, .09f); break;
    case SN_TURBO1: case SN_TURBO2: case SN_TURBO3: {
      int q = k - SN_TURBO1; F up = std::pow(2.f, q * 4 / 12.f), p[2] = {0, .3f}; Svf s;
      b.mono(0, .95f, 0, [&](F t, F dt) { F f = 220 * up * (1 + 1.2f * sat(t / .22f)), v = 0; for (int i = 0; i < 2; i++) { F fr = f * (i ? 1.007f : .993f) * (1 + i * .5f); p[i] += fr * dt, v += saw(p[i], fr * dt); } s.set(700 + 5200 * ex(t, .16f), 1.6f, sr), s.in(v * .4f); return s.lp * at(t, .006f) * ex(t, .20f + q * .05f) * .55f; });
      sweepN(b, 0, .95f, 500 * up, 3800 * up, 1.1f, .8f, .03f, .22f + q * .05f, -.3f), sweepN(b, .01f, .95f, 700 * up, 5000 * up, 1.1f, .7f, .03f, .20f + q * .05f, .3f);
      for (int i = 0; i <= q; i++) bell(b, .02f + i * .05f, note(81 + q * 4 + i * 5), .16f, .16f, (i - 1) * .4f);
      break;
    }
    case SN_BOOST: {
      F p[3] = {0, .3f, .6f}; Svf s;
      b.mono(0, 1.15f, 0, [&](F t, F dt) { F v = 0; for (int i = 0; i < 3; i++) { F fr = note(i == 0 ? 57 : i == 1 ? 64 : 69) * (1 + .5f * smooth(0, .35f, t)); p[i] += fr * dt, v += saw(p[i], fr * dt); } s.set(400 + 4600 * smooth(0, .16f, t) * ex(std::max(0.f, t - .16f), .25f), 1.4f, sr), s.in(v * .33f); return s.lp * at(t, .01f) * ex(t, .34f) * .7f; });
      sweepN(b, 0, 1.15f, 350, 3400, .9f, 1.0f, .05f, .30f, -.35f), sweepN(b, .015f, 1.1f, 450, 4400, .9f, .9f, .05f, .28f, .35f), thump(b, 0, 160, 48, .05f, .7f, .12f); break;
    }
    case SN_PAD: { F p = 0; b.mono(0, .8f, 0, [&](F t, F dt) { F f = 330 * std::pow(2.f, std::floor(std::min(t, .20f) / .05f) * 5 / 12.f); p += f * dt; return (tri(p) + .3f * saw(p, f * dt)) * at(t, .003f) * ex(t, .20f) * .5f; }); sweepN(b, 0, .85f, 600, 5200, 1, .8f, .03f, .22f); break; }
    case SN_COIN: bell(b, 0, 2217, .55f, .085f, -.1f, 1.5f, 1.2f), bell(b, .055f, 2794, .60f, .11f, .15f, 1.5f, 1.4f), bell(b, .055f, 5588, .10f, .05f, .3f); break;
    case SN_BOX: // ガラスがはじける
      sweepN(b, 0, .4f, 7000, 3000, .7f, .8f, .001f, .05f, 0, 2);
      for (int i = 0; i < 34; i++) bell(b, .004f + std::pow(ru(), 2.f) * .42f, rr(1900, 7400), rr(.05f, .20f), rr(.02f, .10f), rr(-.8f, .8f), rr(1.3f, 2.8f), 1.2f);
      thump(b, 0, 320, 140, .03f, .4f, .05f); break;
    case SN_TICK: bell(b, 0, 1568, .7f, .010f, 0, 2, .6f), sweepN(b, 0, .02f, 5000, 5000, 1, .3f, .0005f, .003f); break;
    case SN_ITEM: { int m[4] = {81, 85, 88, 93}; for (int i = 0; i < 4; i++) bell(b, i * .062f, note(m[i]), .42f, .15f, (i - 1.5f) * .25f, 2.f, 1.1f), bell(b, i * .062f, note(m[i] + 12), .10f, .08f, 0); break; }
    case SN_THROW: sweepN(b, 0, .42f, 2600, 500, 1.6f, 1, .02f, .09f, 0, 1, .7f), thump(b, 0, 240, 110, .04f, .4f, .04f); break;
    case SN_HIT:
      thump(b, 0, 180, 44, .03f, 1.0f, .12f), sweepN(b, 0, .5f, 3600, 500, .7f, .9f, .001f, .08f), metal(b, .004f, 410, .32f, .16f, -.3f), metal(b, .07f, 560, .26f, .20f, .35f), metal(b, .19f, 730, .16f, .14f, -.1f), metal(b, .33f, 470, .10f, .12f, .2f);
      splash(b, .05f, .35f, .8f); break;
    case SN_WALL: thump(b, 0, 210, 70, .02f, .9f, .06f), metal(b, 0, 290, .28f, .09f), sweepN(b, .01f, .5f, 2100, 1100, 2.2f, .55f, .01f, .11f); break;
    case SN_BUMP: thump(b, 0, 190, 80, .02f, 1, .05f), sweepN(b, 0, .12f, 1300, 500, .8f, .6f, .001f, .025f), metal(b, 0, 640, .08f, .04f); break;
    case SN_TRICK: { int m[5] = {76, 81, 85, 88, 93}; for (int i = 0; i < 5; i++) bell(b, i * .038f, note(m[i]), .24f, .13f, (i - 2) * .3f, 3.01f, .8f); sweepN(b, 0, .6f, 900, 7000, 1.2f, .55f, .10f, .13f); break; }
    case SN_CRASH: { // 自転車ごと路面にたたきつけられて、ガリガリとすべる
      thump(b, 0, 200, 38, .035f, 1.2f, .15f), sweepN(b, 0, .40f, 6000, 900, .7f, 1.0f, .0008f, .05f);
      const F T[7] = {.004f, .085f, .20f, .37f, .60f, .86f, 1.18f}, H[7] = {360, 540, 690, 430, 610, 480, 750};
      for (int i = 0; i < 7; i++) metal(b, T[i], H[i], .36f * std::pow(.76f, (F)i), .17f - i * .012f, (i % 3 - 1) * .5f), thump(b, T[i], 230, 80, .02f, .5f * std::pow(.7f, (F)i), .05f);
      Svf s, s2; F g = 0, gt = 0; // すべる音: ざらざらした雑音の大きさを、細かく でたらめに変える
      b.mono(.04f, 1.75f, .1f, [&](F t, F dt) { if ((gt -= dt) <= 0) gt = rr(.004f, .018f), g = rr(.15f, 1); s.set(1500 - 500 * t, 1.1f, sr), s.in(wn()), s2.set(420, .8f, sr), s2.in(wn()); return (s.bp * 1.1f + s2.lp * .8f) * (.35f + .65f * g) * at(t, .05f) * fadeEnd(t, 1.7f, 1.25f) * .62f; });
      for (int i = 0; i < 26; i++) drop(b, .05f + ru() * 1.2f, rr(2600, 9000), rr(.0008f, .003f), rr(.05f, .30f) * (1 - i / 34.f), rr(-.7f, .7f));
      break;
    }
    case SN_FALL: { F p = 0; b.mono(0, 1.05f, 0, [&](F t, F dt) { p += 1500 * std::pow(.22f, t) * (1 + .012f * std::sin(TAU * 7 * t)) * dt; return std::sin(TAU * p) * .5f * at(t, .03f) * fadeEnd(t, 1.05f, .4f); }); sweepN(b, 0, 1.05f, 1200, 350, .8f, .4f, .2f, .5f); break; }
    case SN_RESCUE: { int m[4] = {69, 73, 76, 81}; for (int i = 0; i < 4; i++) { F f = note(m[i]); b.mono(i * .09f, 1.1f, (i - 1.5f) * .3f, [&](F t, F) { return (std::sin(TAU * f * t) + .3f * std::sin(TAU * 2 * f * t)) * .28f * at(t, .05f) * ex(t, .32f); }); bell(b, i * .09f, f * 4, .06f, .15f); } sweepN(b, 0, 1.2f, 500, 3000, .8f, .3f, .3f, .3f); break; }
    case SN_LAP: { int m[3] = {76, 81, 88}; for (int i = 0; i < 3; i++) bell(b, i * .10f, note(m[i]), .40f, .24f, (i - 1) * .3f, 2, 1), brass(b, i * .10f, i == 2 ? .30f : .08f, m[i] - 12, .26f); break; }
    case SN_FINAL: {
      int m[7] = {81, 81, 81, 85, 83, 85, 88}; F T[7] = {0, .13f, .26f, .39f, .65f, .78f, .91f}, D[7] = {.09f, .09f, .09f, .20f, .09f, .09f, .80f};
      for (int i = 0; i < 7; i++) brass(b, T[i], D[i], m[i], .36f, -.15f), brass(b, T[i], D[i], m[i] - (i == 6 ? 7 : 4), .26f, .25f), brass(b, T[i], D[i], m[i] - 12, .20f);
      for (int i = 0; i < 7; i++) thump(b, T[i], 160, 60, .03f, .45f, .07f);
      sweepN(b, .91f, 1.2f, 6000, 5000, .6f, .35f, .002f, .32f, 0, 2); break;
    }
    case SN_WIN: {
      int m[9] = {76, 81, 85, 88, 86, 85, 86, 88, 93}; F T[9] = {0, .16f, .32f, .48f, .80f, .96f, 1.12f, 1.28f, 1.60f}, D[9] = {.12f, .12f, .12f, .26f, .12f, .12f, .12f, .26f, 1.5f};
      int c[9][2] = {{69, 73}, {73, 76}, {76, 81}, {81, 85}, {78, 81}, {76, 81}, {78, 83}, {80, 83}, {85, 88}};
      for (int i = 0; i < 9; i++) { brass(b, T[i], D[i], m[i], .34f, 0); for (int j = 0; j < 2; j++) brass(b, T[i], D[i], c[i][j], .20f, j ? .35f : -.35f); thump(b, T[i], 150, 55, .03f, .40f, .08f); }
      brass(b, 1.60f, 1.5f, 57, .30f), sweepN(b, 1.60f, 2.4f, 6500, 5000, .6f, .40f, .002f, .6f, 0, 2);
      for (int i = 0; i < 14; i++) bell(b, 1.62f + i * .07f, note(93 + (i % 5 == 0 ? 0 : i % 5 == 1 ? 4 : i % 5 == 2 ? 7 : i % 5 == 3 ? 12 : 16)), .10f, .20f, (i % 3 - 1) * .6f, 2, 1);
      break;
    }
    case SN_GOAL: { int m[5] = {76, 78, 80, 81, 85}; F T[5] = {0, .15f, .30f, .45f, .75f}, D[5] = {.11f, .11f, .11f, .24f, 1.2f}; for (int i = 0; i < 5; i++) brass(b, T[i], D[i], m[i], .34f), brass(b, T[i], D[i], m[i] - 9, .20f, .3f), brass(b, T[i], D[i], m[i] - 12, .20f, -.3f), thump(b, T[i], 150, 55, .03f, .35f, .08f); sweepN(b, .75f, 1.8f, 6000, 5000, .6f, .3f, .002f, .45f, 0, 2); break; }
    case SN_WARN: for (int i = 0; i < 2; i++) { F f = i ? 1245 : 932; b.mono(i * .10f, .16f, 0, [&](F t, F dt) { return (saw(f * t, f * dt) * .3f + std::sin(TAU * f * t) * .5f) * at(t, .003f) * (t > .075f ? ex(t - .075f, .02f) : 1); }); } break;
    case SN_BOOM: {
      Svf s, s2; b.mono(0, 1.85f, 0, [&](F t, F) { s.set(90 + 3200 * ex(t, .10f), .8f, sr), s.in(wn()); s2.set(120, .7f, sr), s2.in(wn()); return (s.lp * 1.8f * ex(t, .22f) + s2.lp * 5 * ex(t, .5f)) * at(t, .001f); });
      thump(b, 0, 130, 30, .08f, 1.3f, .28f), sweepN(b, .05f, 1.2f, 1800, 500, .7f, .4f, .02f, .25f, -.5f), sweepN(b, .08f, 1.3f, 1500, 400, .7f, .4f, .02f, .28f, .5f);
      for (int i = 0; i < 40; i++) drop(b, .05f + ru() * .9f, rr(300, 3000), rr(.002f, .01f), rr(.05f, .25f), rr(-.8f, .8f)); break;
    }
    case SN_CHARGE1: case SN_CHARGE2: case SN_CHARGE3: { int q = k - SN_CHARGE1; F p = 0, f0 = 520 * std::pow(1.42f, (F)q); b.mono(0, .4f, 0, [&](F t, F dt) { p += f0 * (1 + .9f * sat(t / .09f)) * dt; return (std::sin(TAU * p) + .4f * saw(p, f0 * 2 * dt)) * .5f * at(t, .003f) * ex(t, .075f); }); bell(b, .06f, f0 * 4, .25f, .09f, 0, 1.5f, 1.5f); for (int i = 0; i < 16; i++) drop(b, ru() * .25f, rr(3000, 9000), rr(.001f, .004f), rr(.1f, .35f), rr(-.6f, .6f)); break; }
    case SN_BLOCK: metal(b, 0, 720, .5f, .16f), bell(b, 0, 1760, .35f, .20f, 0, 1.41f, 1.5f), thump(b, 0, 260, 120, .02f, .5f, .04f); break;
    case SN_GUST: sweepN(b, 0, 1.95f, 260, 1300, 1.5f, 1.2f, .45f, .45f, -.6f, 1, .6f), sweepN(b, .08f, 1.85f, 340, 1700, 1.5f, 1.1f, .45f, .42f, .6f, 1, .6f), sweepN(b, .1f, 1.8f, 900, 4200, 2.5f, .4f, .5f, .3f); break;
    case SN_BELL: for (int q = 0; q < 2; q++) { static const F R[] = {1, 2.02f, 2.74f, 3.76f, 5.4f, 6.9f}; F t0 = q * .16f; for (int i = 0; i < 6; i++) { F f = 1046 * R[i], a = .34f / (1 + i * .6f), d = 1.0f / (1 + i * .7f), be = rr(.6f, 2.2f); b.mono(t0, 2.9f, (i % 2 ? .35f : -.35f), [&](F t, F) { return (std::sin(TAU * f * t) + std::sin(TAU * (f + be) * t)) * .5f * a * at(t, .001f) * ex(t, d); }); } sweepN(b, t0, .03f, 6000, 4000, 1, .4f, .0005f, .005f); } break;
    case SN_STALL: for (int i = 0; i < 9; i++) metal(b, i * .075f + rr(0, .02f), rr(500, 800), .3f * (1 - i * .08f), .02f, rr(-.3f, .3f)), thump(b, i * .075f, 180, 90, .01f, .3f, .02f); break;
    case SN_UP: bell(b, 0, note(85), .4f, .06f), bell(b, .06f, note(90), .45f, .09f); break;
    case SN_DOWN: bell(b, 0, note(81), .4f, .05f, 0, 1, .4f), bell(b, .07f, note(76), .4f, .08f, 0, 1, .4f); break;
    case SN_THUNDER: {
      for (int c = 0; c < 2; c++) {
        Svf s, s2; F e = 0; std::vector<F> pk; for (int i = 0; i < 9; i++) pk.push_back(rr(0, 2.6f)), pk.push_back(rr(.3f, 1)), pk.push_back(rr(.15f, .7f)); pk[0] = .02f, pk[1] = 1.2f;
        std::vector<F>& o = c ? b.r : b.l;
        for (int i = 0; i < b.n; i++) { F t = (F)i / sr; e = 0; for (size_t j = 0; j < pk.size(); j += 3) if (t > pk[j]) e += pk[j + 1] * at(t - pk[j], .03f) * ex(t - pk[j], pk[j + 2]); e = std::min(e, 1.6f) * fadeEnd(t, sec, 1.5f); s.set(70 + 180 * ex(t, 1.2f), .7f, sr), s.in(wn()), s2.set(420 + 900 * ex(t, .3f), .7f, sr), s2.in(wn()); o[(size_t)i] = (s.lp * 7 + s2.lp * .55f * ex(t, .8f)) * e; }
      }
      break;
    }
    case SN_UI: bell(b, 0, 1318, .5f, .012f, 0, 2, .5f); break;
    case SN_OK: bell(b, 0, note(81), .4f, .10f), bell(b, .07f, note(88), .45f, .16f), sweepN(b, 0, .5f, 700, 4000, 1, .3f, .05f, .12f), thump(b, 0, 140, 60, .03f, .5f, .07f); break;
    case SN_BACK: bell(b, 0, note(76), .4f, .05f), bell(b, .05f, note(69), .4f, .07f); break;
    case SN_FIRE: { Svf s; b.mono(0, .85f, 0, [&](F t, F) { s.set(500 + 2600 * (1 - t / .85f) + 500 * std::sin(TAU * 23 * t), 2, sr), s.in(wn()); return s.bp * at(t, .02f) * ex(t, .25f) * 1.5f; }); for (int i = 0; i < 60; i++) drop(b, ru() * .7f, rr(1500, 8000), rr(.0008f, .004f), rr(.1f, .5f), rr(-.7f, .7f)); break; }
    case SN_ICE: { sweepN(b, 0, .3f, 6000, 2500, .7f, .7f, .001f, .05f, 0, 2); for (int i = 0; i < 40; i++) bell(b, std::pow(ru(), 1.7f) * .8f, rr(2200, 8800), rr(.05f, .18f), rr(.03f, .16f), rr(-.9f, .9f), rr(1.2f, 3.4f), 1.5f); thump(b, 0, 200, 70, .04f, .8f, .1f), metal(b, 0, 1200, .12f, .15f); break; }

    // ---- くり返す音 ----
    case SL_RAIN:
      bed(b, .6f, 1, .22f, [](F) { return 3600.f; }, [](F t) { return 1 + .12f * std::sin(TAU * t / 5 * 2); }), bed(b, .6f, 0, .10f, [](F) { return 700.f; }, [](F) { return 1.f; });
      for (int i = 0; i < 3600; i++) { F u = ru(); drop(b, ru() * 5, rr(1800, 7200), rr(.0008f, .005f), .03f + .16f * u * u * u * u, rr(-1, 1)); }
      for (int i = 0; i < 260; i++) { F u = ru(); drop(b, ru() * 5, rr(300, 1100), rr(.006f, .022f), .04f + .16f * u * u * u, rr(-1, 1)); }
      peak = .5f; break;
    case SL_WIND: bed(b, 1.3f, 1, 1, [](F t) { return 430 * (1 + .35f * std::sin(TAU * t / 6) + .2f * std::sin(TAU * t / 6 * 3 + 1)); }, [](F t) { return .8f + .2f * std::sin(TAU * t / 6 * 2 + 2); }), bed(b, .8f, 1, .35f, [](F t) { return 1700 * (1 + .25f * std::sin(TAU * t / 6 * 2)); }, [](F t) { return .7f + .3f * std::sin(TAU * t / 6 * 5); }); peak = .6f; break;
    case SL_TYRE: bed(b, .55f, 1, .6f, [](F) { return 3000.f; }, [](F t) { return .85f + .15f * std::sin(TAU * t / 3 * 7); }), bed(b, .8f, 0, .9f, [](F) { return 240.f; }, [](F) { return 1.f; }); for (int i = 0; i < 900; i++) drop(b, ru() * 3, rr(1500, 6000), rr(.001f, .004f), rr(.02f, .16f), rr(-.7f, .7f)); peak = .55f; break;
    case SL_SKID: bed(b, 5, 1, .9f, [](F t) { return 930 * (1 + .03f * std::sin(TAU * t / 2 * 13) + .02f * std::sin(TAU * t / 2 * 29)); }, [](F t) { return .75f + .25f * std::sin(TAU * t / 2 * 17); }), bed(b, 6, 1, .5f, [](F t) { return 1480 * (1 + .03f * std::sin(TAU * t / 2 * 11 + 1)); }, [](F t) { return .7f + .3f * std::sin(TAU * t / 2 * 23); }), bed(b, .6f, 2, .16f, [](F) { return 3500.f; }, [](F) { return 1.f; }); peak = .55f; break;
    case SL_WHEEL: for (int i = 0; i < 96; i++) { F t = i / 96.f, a = i % 3 == 0 ? .5f : .38f; drop(b, t, 3300 + 120 * (i % 3), .0011f, a, -.1f), drop(b, t + .0004f, 5200, .0008f, a * .6f, .1f), drop(b, t, 1450, .0016f, a * .35f, 0); } peak = .6f; break;
    case SL_CHAIN: for (int i = 0; i < 66; i++) { F t = i / 44.f, a = .5f + .3f * std::sin(TAU * t / 1.5f * 6); drop(b, t, rr(1700, 2100), .0016f, .30f * a, -.1f), drop(b, t + .004f, rr(900, 1100), .003f, .2f * a, .1f); } bed(b, 1.2f, 1, .25f, [](F) { return 1500.f; }, [](F t) { return .55f + .45f * std::sin(TAU * t / 1.5f * 6); }); peak = .5f; break;
    case SL_CROWD: {
      for (int i = 0; i < 120; i++) { // 「おー」「わー」の声を、たくさん重ねる
        F t0 = ru() * 6, du = rr(.35f, 1.5f), f0 = ru() < .5f ? rr(130, 240) : rr(230, 460), up = rr(.9f, 1.35f), o = ru(), F1 = mix(480.f, 860.f, o), F2 = mix(900.f, 1350.f, o) * rr(.95f, 1.1f), am = rr(.10f, .42f), vb = rr(4.5f, 6.5f), pa = rr(-1, 1), p = ru(); Svf s1, s2, s3; s1.set(F1, 6, sr), s2.set(F2, 7, sr), s3.set(2700, 6, sr);
        b.mono(t0, du, pa, [&](F t, F dt) { F u = t / du, fr = f0 * mix(up, 1.f, std::fabs(u * 2 - .8f)) * (1 + .012f * std::sin(TAU * vb * t)); p += fr * dt; F x = saw(p, fr * dt) + wn() * .25f; s1.in(x), s2.in(x), s3.in(x); return (s1.bp + s2.bp * .7f + s3.bp * .22f) * am * smooth(0, .12f, u) * smooth(1, .6f, u); });
      }
      for (int i = 0; i < 420; i++) { F t = ru() * 6, f = rr(900, 2200), a = rr(.05f, .30f), pa = rr(-1, 1); Svf s; s.set(f, 1.6f, sr); b.mono(t, .05f, pa, [&](F u, F) { s.in(wn()); return s.bp * a * at(u, .001f) * ex(u, .007f); }); } // 拍手
      bed(b, .7f, 1, .10f, [](F) { return 900.f; }, [](F t) { return 1 + .25f * std::sin(TAU * t / 6 * 2); }); peak = .6f; break;
    }
    case SL_WATER: bed(b, .6f, 1, .8f, [](F t) { return 1500 * (1 + .25f * std::sin(TAU * t / 3 * 5)); }, [](F t) { return .75f + .25f * std::sin(TAU * t / 3 * 11); }); for (int i = 0; i < 420; i++) { F t = ru() * 3, f = rr(320, 1500), d = rr(.008f, .03f), a = rr(.05f, .35f), g = rr(.5f, 2.f), p = 0; b.mono(t, d * 6, rr(-.8f, .8f), [&](F u, F dt) { p += f * (1 + g * u / (d * 6)) * dt; return std::sin(TAU * p) * a * at(u, .002f) * ex(u, d); }); } peak = .6f; break;
    case SL_TRAIN: for (int i = 0; i < 8; i++) sweepN(b, i * .2f, .19f, i % 2 ? 1500 : 1100, i % 2 ? 700 : 500, 1.2f, i % 4 ? .7f : 1, .01f, .05f, i % 2 ? .3f : -.3f), thump(b, i * .2f, 120, 60, .02f, .5f, .04f); { F p[2] = {0, 0}; b.mono(0, 1.6f, 0, [&](F, F dt) { F v = 0; for (int i = 0; i < 2; i++) { F f = i ? 165 : 110; p[i] += f * dt, v += tri(p[i]); } return v * .12f; }); } peak = .6f; break;
    case SL_STAR: { int S[12] = {81, 85, 88, 93, 90, 88, 83, 86, 90, 95, 92, 88}; for (int i = 0; i < 24; i++) bell(b, i * .1f, note(S[i % 12] + 12), i % 3 ? .20f : .30f, .10f, (i % 5 - 2) * .35f, 2, .9f); for (int i = 0; i < 60; i++) bell(b, ru() * 2.4f, rr(4000, 9500), rr(.02f, .07f), rr(.02f, .08f), rr(-1, 1)); peak = .55f; break; }
  }
  // 大きさをそろえ、直流を抜き、出力へ
  F ml = 0, mr = 0, mx = 1e-6f;
  for (int i = 0; i < b.n; i++) ml += b.l[(size_t)i], mr += b.r[(size_t)i];
  ml /= b.n, mr /= b.n;
  for (int i = 0; i < b.n; i++) { F &x = b.l[(size_t)i], &y = b.r[(size_t)i]; x -= ml, y -= mr; mx = std::max(mx, std::max(std::fabs(x), std::fabs(y))); }
  F g = peak / mx;
  out.resize((size_t)b.n * 2);
  for (int i = 0; i < b.n; i++) { F w = loop ? 1 : std::min(1.f, (F)(b.n - i) / (sr * .01f)); out[(size_t)i * 2] = b.l[(size_t)i] * g * w, out[(size_t)i * 2 + 1] = b.r[(size_t)i] * g * w; }
}
