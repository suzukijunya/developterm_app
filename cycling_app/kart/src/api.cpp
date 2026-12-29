// ブラウザとの受け渡し。大きなデータは、番地(kt_ptr)と個数(kt_num)で渡す
#include "city.h"
#include "tex.h"
#include "scene.h"
#include "sound.h"
#include <cstdlib>
#ifdef __EMSCRIPTEN__
#define EXPORT(n) __attribute__((export_name(n)))
#else
#define EXPORT(n)
#endif
static Track T;
static MB* M = nullptr;
static std::vector<Chunk> C;
static std::vector<F> crowd;
static std::vector<uint8_t> tA, tB, rip;
static std::vector<F> snd;
static Sim S;
static Scene G;
static MB* PM = nullptr;
static Range PR[PT_N];
static F rigBuf[2 + MAXJ + BN_N + 30 + MAXJ * 12];

extern "C" {
EXPORT("kt_alloc") void* kt_alloc(int n) { return std::malloc((size_t)n); }
EXPORT("kt_free") void kt_free(void* p) { std::free(p); }
// コースと街を組み立てる
EXPORT("kt_world") int kt_world(int id) {
  if (!buildCourse(T, id)) return 0;
  delete M;
  M = new MB;
  City c(*M, T);
  c.build();
  C = chunkify(*M, 32);
  crowd.clear();
  for (size_t i = 0; i < c.crowd.size(); i++) crowd.push_back(c.crowd[i].x), crowd.push_back(c.crowd[i].y), crowd.push_back(c.crowd[i].z), crowd.push_back(c.crowdYaw[i]);
  G.initCrowd(T, crowd);
  if (!PM) PM = new MB, buildParts(*PM, PR);
  S.t = &T;
  return 1;
}
// 人の骨: 名前から引いた番号と、バインドの行列を受けとる
EXPORT("kt_rig") int kt_rig(int k) {
  if (k < 0 || k >= NRIG) return 0;
  Rig& g = G.rig[k];
  const F* p = rigBuf;
  g.n = std::min((int)p[0], MAXJ), g.sc = p[1], p += 2;
  for (int i = 0; i < g.n; i++) g.par[i] = (int)p[i];
  p += MAXJ;
  for (int i = 0; i < BN_N; i++) g.bone[i] = (int)p[i];
  p += BN_N;
  for (int i = 0; i < 30; i++) g.fing[i / 15][i / 3 % 5][i % 3] = (int)p[i];
  p += 30;
  for (int i = 0; i < g.n; i++, p += 12) { M4& m = g.ibm[i]; m.x = V3(p[0], p[1], p[2]), m.y = V3(p[3], p[4], p[5]), m.z = V3(p[6], p[7], p[8]), m.p = V3(p[9], p[10], p[11]), g.rest[i] = mInv(m); }
  g.done();
  return g.n;
}
// レース
EXPORT("kt_start") void kt_start(int cls, int laps, int bike, int look, int seed, int grid, int demo) {
  S.start(&T, cls, laps, bike, look, seed, grid), S.demo = demo;
  for (PoseS& p : G.ps) p = PoseS();
  G.warm = false, G.frame(S, 0);
}
EXPORT("kt_step") void kt_step(F dt, F steer, int btn, int assist, int autoGas) { S.in.steer = steer, S.in.btn = btn, S.assist = assist, S.autoGas = autoGas, S.step(dt), G.frame(S, dt); }
// はじめの画面: 走らせずに、自分の乗り手のまわりにカメラを置いて1コマ進める(az: 正面から左回りの角度 el: 見上げる角度 sx: 画面の中で横にずらす量)
EXPORT("kt_menu") void kt_menu(F dt, F az, F h, F dist, F ty, F sx, F fov) {
  const Racer& r = S.R[0];
  Cam& c = S.cam;
  F a = r.dir + az;
  V3 at = r.p + V3(0, ty, 0), eye = r.p + V3(std::sin(a) * dist, h, std::cos(a) * dist), f = norm(at - eye), rt = norm(cross(f, V3(0, 1, 0)));
  eye += rt * sx, at += rt * sx, f = norm(at - eye), rt = norm(cross(f, V3(0, 1, 0)));
  c.eye = eye, c.f = f, c.r = rt, c.u = cross(rt, f), c.vel = V3(), c.fov = fov, c.back = 0;
  S.phase = 0, S.phT = 0, S.time = -99;
  S.flash = std::max(0.f, S.flash - dt * 2.6f), S.thunder -= dt;
  if (S.thunder < 0) S.thunder = S.rng.r(11, 26), S.flash = S.rng.r(.4f, .9f), S.event(EV_THUNDER, -1, r.p, 0, 0, S.flash);
  G.frame(S, dt);
}
EXPORT("kt_skip") void kt_skip(int phase) { if (S.phase == 0 && phase == 1) S.phT = std::max(S.phT, 99.f); }
enum { P_VTX, P_IDX, P_CHUNK, P_TF, P_LIGHT, P_CROWD, P_TEXA, P_TEXB, P_RIP, P_SMP, P_CPS, P_RIGB = 19, P_PVTX, P_PIDX, P_PRANGE, P_VIEW = 30, P_RC, P_BK, P_INST, P_DRAW, P_CINST, P_CDRAW, P_PV, P_BONES, P_LI, P_EV, P_BOXES, P_COINS, P_SND };
EXPORT("kt_ptr") void* kt_ptr(int k) {
  switch (k) {
    case P_VTX: return M->v.data(); case P_IDX: return M->ix.data(); case P_CHUNK: return C.data(); case P_TF: return M->tf.data(); case P_LIGHT: return M->lights.data();
    case P_CROWD: return crowd.data(); case P_TEXA: return tA.data(); case P_TEXB: return tB.data(); case P_RIP: return rip.data(); case P_SMP: return T.s.data(); case P_CPS: return T.cpS.data();
    case P_RIGB: return rigBuf; case P_PVTX: return PM->v.data(); case P_PIDX: return PM->ix.data(); case P_PRANGE: return PR;
    case P_VIEW: return G.view; case P_RC: return G.rc; case P_BK: return G.bk; case P_INST: return G.inst.data(); case P_DRAW: return G.draws.data(); case P_CINST: return G.cinst.data(); case P_CDRAW: return G.cdraws.data();
    case P_PV: return G.pv.data(); case P_BONES: return G.bones.data(); case P_LI: return G.li; case P_EV: return S.ev; case P_BOXES: return T.boxes.data(); case P_COINS: return T.coins.data(); case P_SND: return snd.data();
  }
  return nullptr;
}
EXPORT("kt_num") int kt_num(int k) {
  switch (k) {
    case P_VTX: return (int)M->v.size(); case P_IDX: return (int)M->ix.size(); case P_CHUNK: return (int)C.size(); case P_TF: return (int)M->tf.size(); case P_LIGHT: return (int)M->lights.size();
    case P_CROWD: return (int)crowd.size() / 4; case P_SMP: return T.n; case P_CPS: return (int)T.cpS.size();
    case P_PVTX: return (int)PM->v.size(); case P_PIDX: return (int)PM->ix.size(); case P_PRANGE: return PT_N; case P_INST: return (int)G.inst.size(); case P_DRAW: return (int)G.draws.size(); case P_CINST: return (int)G.cinst.size(); case P_CDRAW: return (int)G.cdraws.size();
    case P_PV: return (int)G.pv.size() / 12; case P_BONES: return (int)G.bones.size(); case P_LI: return G.nl; case P_EV: return S.evN; case P_BOXES: return (int)T.boxes.size(); case P_COINS: return (int)T.coins.size(); case P_SND: return (int)snd.size();
    case 103: return G.nSolid; case 104: return MAXJ; case 105: return NRIG; case 106: return NCP; case 107: return PT_SOLID_N;
    case 100: return MB::LMW; case 101: return M->lmh; case 102: return TEX_N;
  }
  return 0;
}
// 小数の値: 0 コースの長さ 1 スタートの線の場所(どちらも m)
EXPORT("kt_f") F kt_f(int k) { return k == 0 ? T.len : T.startS; }
EXPORT("kt_aspect") void kt_aspect(F a) { S.aspect = a; }
EXPORT("kt_tex") void kt_tex(int layer, int size) { texInit(size), tA.resize((size_t)size * size * 4), tB.resize((size_t)size * size * 4), texLayer(layer, tA.data(), tB.data()); }
EXPORT("kt_texm") F kt_texm(int layer) { return TEX_M[layer]; }
// 効果音を1つ作る(k: sound.h の番号)。kt_ptr(43) に左右交互の音、kt_num(43) にその数
EXPORT("kt_snd") int kt_snd(int k, F sr) { if (k < 0 || k >= SN_N) return 0; makeSound(k, sr, snd); return (int)snd.size() / 2; }
EXPORT("kt_rip") void kt_rip(int size, int frames) { rip.resize((size_t)size * size * frames * 2), ripples(rip.data(), size, frames); }
}
