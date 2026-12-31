// レースの中身。画面・音とは切り離してあり、時間だけを進める
#pragma once
#include "courses.h"

const int NR = 8;           // 走る人数(0 番が自分)
const int MAXE = 48;        // 道の上の物(飛ぶ・置くアイテム)
const int MAXP = 6000;      // 粒(しぶき・火花・紙吹雪)
const int MAXEV = 64;       // 音や文字で知らせる出来事

// ボタン
enum { B_GAS = 1, B_BRAKE = 2, B_DRIFT = 4, B_ITEM = 8, B_BACK = 16, B_UP = 32, B_LOOK = 64, B_FWD = 128 }; // B_FWD: 空中で前へ回る(キーの ↑。こぐキーと同じなので、別の印にする)
struct Input { F steer = 0; int btn = 0; };

enum Item { I_NONE, I_GEL, I_GEL3, I_BOTTLE, I_BOTTLE3, I_FIRE, I_CONE, I_CONE3, I_IMO, I_BELL, I_BUBBLE, I_HELM, I_TRAIN, I_WIND, I_COMET, I_COINS, I_N };
enum RState { RS_RUN, RS_SPIN, RS_FLIP, RS_FALL, RS_RESCUE, RS_CRASH }; // RS_CRASH: 着地に失敗して、転んでいる
// 出来事
enum Ev { EV_COUNT, EV_GO, EV_HOP, EV_LAND, EV_TURBO, EV_BOOST, EV_PAD, EV_COIN, EV_BOX, EV_ROULETTE, EV_ITEM, EV_USE, EV_HIT, EV_WALL, EV_BUMP, EV_TRICK, EV_FLY, EV_FALL, EV_RESCUE, EV_LAP, EV_FINISH, EV_WARN, EV_THROW, EV_BOOM, EV_CHARGE, EV_BLOCK, EV_WIND, EV_BELL, EV_STALL, EV_SLIP, EV_RANK, EV_SPLASH, EV_THUNDER, EV_ALLDONE, EV_STICK, EV_CRASH, EV_THUD };

struct BikeDef { F top, acc, turn, drift, weight, boost; }; // 1 がふつう

struct Racer {
  int id = 0, look = 0, bike = 0;
  bool ai = true;
  // 動き
  V3 p, kick, n{0, 1, 0};       // 足もとの場所・横に押された速さ・地面の向き
  F dir = 0, v = 0, vy = 0;     // 進む向き・速さ・上下の速さ
  F st = 0, body = 0, lean = 0, pitch = 0, slide = 0; // ハンドル・体の向きのずれ・傾き・前後の傾き
  bool air = false, fly = false; // fly: ジャンプ台(か大ジャンプ)から飛んでいる。この間だけ、技ができる
  F airT = 0, landT = 9, hopT = 9;
  int idx = 0; F s = 0, d = 0;  // コースの上の場所
  double prog = 0;              // 走った長さ(スタートの線からの)
  int surf = 0, fl = 0;
  bool off = false;
  // ドリフト
  int dd = 0; F charge = 0; int tier = 0; bool wantDrift = false;
  // ダッシュ
  F boostT = 0, boostK = 1, slipT = 0, slipFx = 0; int boostKind = 0;
  int rampKind = 0; F rampT = 9, onT = 0;   // 台の種類(1 小さい 2 大きい)・台をはなれてからの秒・台に乗っている秒
  // 空中の技(sim_trick.cpp)
  F aimV = 0; // 飛んでいる間、着地する所の車や人をよけて、横へずれる速さ(右が +)
  F aF = 0, aS = 0, aR = 0, wF = 0, wS = 0, wR = 0; // 車体の回り: 前後(後ろへ回るのが +)・横(左が +)・寝かせ(右へ倒すのが +)と、その速さ
  F kT[5] = {}; int mute = 0;   // 上・下・左・右・ドリフトを押している秒と、いちど放すまで技にしない印
  int nF = 0, nS = 0, nR = 0; bool whip = false; F sR = 0; // 回った数・寝かせた数
  F left = 0, tF = 0, tS = 0, tR = 0; // 着地まであと何秒・相手がめざす回り
  int res = 0; F resT = 9;      // 着地の結果(1 成功 2 完ぺき 3 転んだ)と、それからの秒
  M4 att, att0; V3 cw; F cy = 0, upK = 0, thudT = 0; // 転んでいる間の自転車: 向き・回る速さ・まん中の高さ・起き上がり
  M4 bat, bat0; V3 bcw; F bx = 0, bz = 0, by = 0, bvx = 0, bvz = 0, bvy = 0, bx0 = 0, bz0 = 0, by0 = 0, limp = 0; // 投げ出された乗り手: 向き・回る速さ・自転車からの横と前のずれ・おなかの高さ・その速さ・力のぬけ具合
  V3 gn{0, 1, 0}; F gh = 0;     // 転んでいる所の地面の向きと高さ
  // やられ・無敵
  int state = RS_RUN; F stT = 0, inv = 0, spin = 0; int hitBy = -1;
  F star = 0, train = 0, wind = 0, imo = 0;
  // アイテム
  int item[2] = {0, 0}, cnt[2] = {0, 0}; F roul = 0; int roulTo = 0, roulSlot = 0, orbit = 0; F orbitA = 0;
  int trail = 0;                // 後ろに持っている物
  int coins = 0;
  // レース
  int lap = 0, rank = 0; bool fin = false; F finT = 0, lapT0 = 0, best = 0; F stall = 0; F gasFrom = 99; int wrong = 0; F wrongT = 0;
  F lapTimes[8] = {};
  F safeS = 0;
  int prevBtn = 0;
  F crank = 0, wheel = 0, pedal = 0; // 見た目(ペダル・車輪の回り)
  F bumpT = 0, wallT = 9, useT = 9, coinT = 9, cheer = 0;
  // 相手の頭
  F skill = 1, laneO = 0, lane = 0, laneT = 0, thinkT = 0, itemW = 0, aiMul = 1; bool aiDrift = false; int aiTier = 2; F stuckT = 0; F avoid = 0; F jam = 0; // jam: 車にはさまれて動けない時間
  bool leap = false; F lift = 0, liftV = 0; // 行って終わりのコースの大ジャンプ: 飛ぶ線からの高さ
};
struct Ent {
  int type = 0, owner = -1, target = -1, st = 0, idx = 0, n = 0; // type: Item の番号(I_CONE, I_BOTTLE, I_FIRE, I_BUBBLE, I_COMET)。100: 泡の爆発 101: ベルの輪 102: 落ちたコイン
  V3 p; F yaw = 0, v = 0, vy = 0, t = 0, s = 0, d = 0, h = 0, spin = 0;
};
struct Part { V3 p, v; F life = 0, max = 1, size = .1f, grow = 0, drag = 1, grav = 0; uint8_t r = 255, g = 255, b = 255, a = 255; int type = 0; }; // type 0: 水 1: 火花(光る線) 2: けむり・もや 3: 紙吹雪 4: 光の玉 5: 泡
struct Event { int type, who, a, b; V3 p; F x; };
struct Mover { F type, s, d, v, hw, hl, hit, pad; }; // 街の車(1。pad: 道の向きから、右へ何ラジアン向いているか)・自転車の人(2)・歩く人(3)・落ちてくる物(4。相手がよけるだけ。pad: 見落とした選手の印): 場所・進む速さ・半分の幅・半分の長さ・当たった印
struct Slant { F T = 0, W, L; }; // ななめを向いた車を、道の向きで見た形: 1m 進むごとに横へずれる量・横の半分の幅・前後の半分の長さ
inline Slant slantOf(const Mover& m) {
  if (m.type != 1 || std::fabs(m.pad) < .02f) return {0, m.hw, m.hl};
  F c = std::cos(m.pad), s = std::fabs(std::sin(m.pad));
  if (s > .72f) return {0, m.hw * std::fabs(c) + m.hl * s, m.hl * std::fabs(c) + m.hw * s}; // 横を向いている
  return {std::sin(m.pad) / c, m.hw / c, m.hl * c + m.hw * s};
}
const int MAXMV = 40;

struct Cam { V3 eye, r, u, f, vel; F fov = 1, yaw = 0, pitch = 0, dist = 4.6f, y = 0, shake = 0, back = 0, sky = 0, side = 1, fall = 0; V3 off; bool init = false; }; // fall・off: 転んでいる間、投げ出された乗り手のほうを、近くから映す。 sky: 飛んでいる間、少しはなれて横から見る強さ side: どちら側から

struct Sim {
  Track* t = nullptr;
  Racer R[NR];
  Ent E[MAXE];
  Part P[MAXP]; int pn = 0;
  Event ev[MAXEV]; int evN = 0;  // evN は通し番号(読む側が追いかける)
  Rng rng{7};
  F time = -99, dt = 0, race = 0; // time: 0 がスタート
  int phase = 0;                 // 0 紹介 1 カウント 2 レース 3 自分がゴール 4 全員ゴール
  F phT = 0;
  int cls = 1, laps = 3, order[NR] = {};
  F topBase = 24.5f, aiBase = 1, aspect = 16 / 9.f; // aspect: 画面の横 / 縦
  bool assist = false, autoGas = false, demo = false;
  Input in;
  Cam cam;
  Mover mv[MAXMV]; int nmv = 0;
  F thunder = 0, flash = 0, warn = 0, mercy = 0, bigT = 0; int warnType = 0; // mercy: 自分がやられた直後は、相手がねらわない

  void start(Track* tr, int cls, int laps, int bike, int look, int seed, int grid);
  void step(F dt);
  void event(int type, int who, V3 p, int a = 0, int b = 0, F x = 0) { ev[evN % MAXEV] = {type, who, a, b, p, x}; evN++; }
  // 走り
  void racer(Racer& r, const Input& in, F h);
  void ground(Racer& r, F h);
  void walls(Racer& r, F h);
  void pairs(F h);
  void ranks();
  void boost(Racer& r, F t, F k, int kind);
  bool hit(Racer& r, int kind, int by, int item); // kind 0: くるくる 1: ふっとぶ
  void rescue(Racer& r);
  // 空中の技と、転ぶ動き(sim_trick.cpp)
  M4 frameOf(const Racer& r, F yaw, F lean) const;
  M4 trickM(const Racer& r) const;
  M4 crashM(const Racer& r) const;
  M4 riderM(const Racer& r) const;
  static F lowest(const M4& W, V3 P, V3 n, bool body);
  F airLeft(const Racer& r) const;
  void takeoff(Racer& r);
  void thinkAir(const Racer& r, Input& q) const;
  void tricks(Racer& r, const Input& q, F h);
  void aim(Racer& r, F h);
  F shutAt(const Racer& r, F s, F x, F T) const;
  int cueOf(const Racer& r) const; // いま放すと、ちょうど起きるキー(1 前後 / 2 横 / 4 寝かせ)
  F badness(const Racer& r, int* why = nullptr) const;
  F safeOf(int k) const; // 着地してよいずれ(k 0: 前後 1: 横 2: 寝かせ)
  bool touchdown(Racer& r);
  void crash(Racer& r, int why);
  void tumble(Racer& r, const Ground& g, bool pit, F h);
  F topOf(const Racer& r) const;
  // アイテム
  int roll(const Racer& r);
  void give(Racer& r, int item);
  void items(Racer& r, const Input& in, F h);
  void use(Racer& r, bool back, bool up);
  Ent* add(int type, int owner, V3 p);
  void ents(F h);
  void pickups(Racer& r);
  void blast(V3 p, F rad, int by, int item);
  // 相手
  Input think(Racer& r, F h);
  void thinkItem(Racer& r, Input& q, F km, F h);
  // 行って終わりのコース(open.cpp)
  void movers(Racer& r, F h);
  // 車 m を、その車の向きの箱で見る。u・w: 車の前後・横の軸(道の向きに近いほうを前後にする) uy: u の向き a・b: 選手から見た車のまん中(前・右) c: u と道の向きの近さ
  struct Box { V3 u, w; F uy, hl, hw, a, b, c; };
  Box boxOf(const Racer& r, const Mover& m, F dd = 0) const;
  void swing(Racer& r, F h); // 車や柵のすぐ横では、前輪・後輪・肩が入りこまないように、車体の向きと傾きをおさえる(見た目だけ)
  F openLane(Racer& r, F& want, F& lo, F& hi, bool& hurry);
  static F tightK(F k);
  F tightAt(F s) const;
  F cornerV(F s, F wm, F dec) const;
  void openIntro(F T, V3& eye, V3& at, F& fov) const;
  // 粒とカメラ
  Part* part(int type, V3 p, V3 v, F life, F size, int rgb, int a = 255);
  void fx(F h);
  void camera(F h);
  void inside(V3& eye, int idx) const;
  int emitK = 0; F emitT = 0;
};
extern const BikeDef BIKES[5];
