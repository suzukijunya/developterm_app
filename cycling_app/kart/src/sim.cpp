// 走りの計算: ハンドル・ドリフトのためダッシュ・ジャンプ・壁・ぶつかり合い・順位(空中の技は sim_trick.cpp)
#include "sim.h"

// エアロ(最高速)/ スプリント(ダッシュが長い)/ オールラウンド / クリテリウム(加速と小回り)/ どっしり(重い)
const BikeDef BIKES[5] = {{1.022f, .90f, .95f, .97f, 1.0f, 1.0f}, {1.008f, .97f, .97f, 1.02f, 1.08f, 1.14f}, {1.0f, 1.0f, 1.0f, 1.0f, 1.0f, 1.0f}, {.985f, 1.18f, 1.09f, 1.10f, .88f, .98f}, {1.014f, .88f, .94f, 1.0f, 1.32f, 1.04f}};

static const F TIER_T[4] = {0, .85f, 1.75f, 2.9f}, TIER_B[4] = {0, .65f, 1.15f, 1.85f}, TIER_K[4] = {1, 1.24f, 1.29f, 1.35f};
static const F GRAV = 21;

void Sim::start(Track* tr, int c, int lp, int bike, int look, int seed, int grid) {
  t = tr, cls = c, laps = lp;
  rng = Rng((uint32_t)seed * 7919u + 13u);
  topBase = c == 0 ? 22.0f : c == 1 ? 24.6f : 27.2f;
  aiBase = c == 0 ? .912f : c == 1 ? .926f : .984f;
  for (Ent& e : E) e = Ent();
  for (Part& q : P) q.life = 0;
  time = -99, race = 0, phase = 0, phT = 0, nmv = 0, warn = 0, flash = 0, thunder = rng.r(9, 20), cam = Cam(), in = Input();
  static const F SK[NR - 1] = {0, .007f, .016f, .028f, .042f, .058f, .076f}; // 腕の差(いちばん下の人は約8%遅い)
  int used = 1 << look, sk[NR];
  for (int i = 0; i < NR; i++) sk[i] = i - 1;
  for (int i = NR - 1; i > 1; i--) std::swap(sk[i], sk[1 + rng.i(i)]); // 腕の順番は、毎回まぜる
  for (int i = 0; i < NR; i++) {
    Racer& r = R[i];
    r = Racer();
    r.id = i, r.ai = i > 0;
    if (i == 0) r.look = look, r.bike = bike;
    else {
      int k = rng.i(NR);
      while (used & (1 << k)) k = (k + 1) % NR;
      used |= 1 << k, r.look = k, r.bike = rng.i(5);
    }
    // 並ぶ順: grid 番目に自分
    int g = i == 0 ? grid : i <= grid ? i - 1 : i;
    F row = (F)(g / 2) * 3.6f + (g & 1) * 1.8f + 2.0f, d = (g & 1) ? 1.7f : -1.7f;
    r.s = t->wrapS(t->startS - row);
    if (!t->loop) d = clampf(d, Track::lo(t->at(r.s), .8f), Track::hi(t->at(r.s), .8f));
    r.d = d, r.p = t->pos(r.s, r.d), r.dir = t->yawAt(r.s), r.prog = -row;
    r.idx = t->wrap((int)(r.s / t->ds)), r.safeS = r.s;
    r.skill = i ? 1 - SK[sk[i]] : 1, r.laneO = rng.r(-1.6f, 1.6f), r.lane = d, r.rank = g;
    r.gasFrom = r.ai ? rng.r(-2.0f, .1f) : 99;
    order[g] = i;
  }
  for (Spot& b : t->boxes) b.t = b.s < -1e5f ? 1e9f : 0;
  for (Spot& b : t->coins) b.t = b.s < -1e5f ? 1e9f : 0;
}

F Sim::topOf(const Racer& r) const {
  F k = topBase * BIKES[r.bike].top * (1 + .006f * std::min(10, r.coins));
  if (r.ai) k *= aiBase * r.skill * r.aiMul * t->aiK;
  return k;
}

void Sim::boost(Racer& r, F T, F k, int kind) {
  if (T * k > r.boostT * r.boostK || r.boostT <= 0) r.boostT = std::max(r.boostT, T * BIKES[r.bike].boost), r.boostK = std::max(r.boostT > 0 ? r.boostK : 1.f, k), r.boostKind = kind;
  F top = topOf(r);
  r.v = std::max(r.v, std::min(top * (k - .05f), r.v + top * .28f));
}

bool Sim::hit(Racer& r, int kind, int by, int item) {
  if (r.state != RS_RUN || r.inv > 0 || r.star > 0 || r.train > 0) return false;
  r.state = kind ? RS_FLIP : RS_SPIN, r.stT = 0, r.hitBy = by, r.boostT = 0, r.boostK = 1, r.dd = 0, r.charge = 0, r.tier = 0, r.fly = false;
  int lost = std::min(3, r.coins);
  r.coins -= lost;
  if (kind) r.vy = 8.4f, r.air = true, r.airT = 0, r.v *= .25f;
  if (r.trail) r.trail = 0;
  event(EV_HIT, r.id, r.p, kind, by, (F)item);
  for (int i = 0; i < lost * 4; i++) part(1, r.p + V3(0, .9f, 0), V3(rng.r(-4, 4), rng.r(3, 7), rng.r(-4, 4)), .7f, .05f, 0xffcf40);
  if (r.id == 0) cam.shake = std::max(cam.shake, kind ? 1.f : .6f);
  return true;
}

void Sim::rescue(Racer& r) {
  // 切れ目に落ちたら、その先へ。ほかは、最後に安全だった所へ戻す
  F s = r.safeS;
  int in_ = 0;
  for (int k = 0; k < 90; k++) {
    bool g = t->at(r.safeS + k * t->ds).fl & FL_GAP;
    if (g) in_ = 1;
    else if (in_) { s = r.safeS + k * t->ds + 4; break; }
    else if (k > 32) break;
  }
  F w = t->loop ? 2.f : std::min(2.f, std::max(.3f, t->at(s).hw - .7f));
  r.s = t->wrapS(s), r.d = clampf(r.d, -w, w), r.p = t->pos(r.s, r.d, 2.2f), r.dir = t->yawAt(r.s), r.idx = t->wrap((int)(r.s / t->ds + .5f));
  r.v = 0, r.vy = 0, r.kick = V3(), r.air = true, r.airT = 0, r.fly = false, r.dd = 0, r.charge = 0, r.boostT = 0, r.body = 0, r.lean = 0, r.aF = r.aS = r.aR = 0, r.state = RS_RUN, r.inv = 2.0f;
  event(EV_RESCUE, r.id, r.p);
}

// ---- 1台を動かす ----
void Sim::racer(Racer& r, const Input& in0, F h) {
  Input q = in0;
  const BikeDef& B = BIKES[r.bike];
  bool go = time >= 0;
  int press = q.btn & ~r.prevBtn;
  // スタートのタイミング
  if (!go) {
    if ((q.btn & B_GAS) && !(r.prevBtn & B_GAS) && !r.ai) r.gasFrom = time;
    if (!(q.btn & B_GAS) && !r.ai) r.gasFrom = 99;
  }
  // やられている間・助けられている間
  if (r.state != RS_RUN) {
    r.stT += h;
    q.steer = 0, q.btn = 0;
    if (r.state == RS_SPIN) {
      r.v = damp(r.v, 0, 2.6f, h), r.spin = std::min(1.f, r.stT / 1.05f);
      if (r.stT > 1.15f) r.state = RS_RUN, r.inv = 1.4f, r.spin = 0;
    } else if (r.state == RS_FLIP) {
      r.v = damp(r.v, 0, .8f, h), r.spin = std::min(1.f, r.stT / .95f);
      if (r.stT > 1.55f) r.state = RS_RUN, r.inv = 1.6f, r.spin = 0;
    } else if (r.state == RS_FALL) {
      if (r.stT > .75f) rescue(r);
    }
  }
  r.inv = std::max(0.f, r.inv - h), r.star = std::max(0.f, r.star - h), r.wind = std::max(0.f, r.wind - h), r.imo = std::max(0.f, r.imo - h), r.stall = std::max(0.f, r.stall - h);
  r.landT += h, r.hopT += h, r.rampT += h, r.wallT += h, r.useT += h, r.coinT += h, r.resT += h, r.bumpT = std::max(0.f, r.bumpT - h);
  bool run = r.state == RS_RUN && go, sky = r.fly && r.air; // sky: ジャンプ台から飛んでいる(ボタンは、車体を回すのに使う)
  F top = topOf(r), sp = std::fabs(r.v);
  bool gas = run && !sky && ((q.btn & B_GAS) || (autoGas && !r.ai && !(q.btn & B_BRAKE))) && r.stall <= 0, brk = run && !sky && (q.btn & B_BRAKE);
  if (brk && !r.ai && (r.rampT < .05f || t->rampH(r.s + r.v * .4f, r.d) > 0)) brk = false, gas = r.stall <= 0; // 台のすぐ手前と上で ↓ を押すのは、後ろへ回るため。ブレーキにしない

  // アシスト列車: 道の線にそって、自動で速く走る
  if (r.train > 0) {
    r.train -= h;
    q.btn &= ~(B_DRIFT | B_BRAKE), gas = true, brk = false;
    F look = 9 + r.v * .3f, ls = r.s + look;
    V3 a = t->pos(ls, t->lineAt(ls)) - r.p;
    r.dir = dampA(r.dir, std::atan2(a.x, a.z), 9, h), q.steer = 0, r.dd = 0;
    r.v = damp(r.v, topBase * 1.62f, 3.5f, h);
    if (r.train <= 0) r.inv = 1.2f, boost(r, .8f, 1.25f, 4);
  }

  // ハンドル
  F st = clampf(q.steer, -1, 1);
  if (assist && !r.ai && run && !r.air) { // ハンドルの助け: 壁に当たりそうなら、道の向きへもどす
    F T_ = .55f, a = wrapA(r.dir - t->yawAt(r.s)), nd = r.d - std::sin(a) * r.v * T_, lim = t->at(r.s).hw - .6f;
    if (!t->loop) lim = std::max(.6f, nd > 0 ? Track::hi(t->at(r.s), .5f) : -Track::lo(t->at(r.s), .5f));
    F k = t->at(r.s + r.v * T_).k * r.v; // 道の曲がり(右が +)
    F need = smooth(lim - 2.0f, lim + .6f, std::fabs(nd));
    if (need > 0 && nd * -std::sin(a) >= -.5f) st = mix(st, clampf((nd > 0 ? -1.f : 1.f) + k * .5f, -1, 1), need * .9f);
  }
  r.st = damp(r.st, sky ? 0 : st, r.air ? 7.f : 13.f, h);

  // ドリフト: 小さく跳ねて、着地のときにハンドルを切っていた側へ滑りはじめる
  if (run && (press & B_DRIFT) && !r.air && t->rampH(r.s, r.d) <= 0) r.vy = 3.1f, r.air = true, r.airT = 0, r.hopT = 0, r.wantDrift = true, event(EV_HOP, r.id, r.p);
  bool hold = q.btn & B_DRIFT;
  if (run && hold && !r.air && !r.dd && r.v > 9.5f && std::fabs(st) > .28f && (r.wantDrift || r.landT < .25f)) r.dd = st > 0 ? 1 : -1, r.charge = 0, r.tier = 0, r.wantDrift = false;
  if (!hold) r.wantDrift = false;
  if (r.dd) {
    if (!hold || r.v < 7.5f || !run) {
      if (!hold && run && r.tier > 0) {
        boost(r, TIER_B[r.tier], TIER_K[r.tier], 1), event(EV_TURBO, r.id, r.p, r.tier);
        F yaw = r.dir + r.body;
        for (int i = 0; i < 14; i++) part(1, r.p - fwdOf(yaw) * .5f + V3(0, .15f, 0), V3(rng.r(-2, 2), rng.r(1, 4), rng.r(-2, 2)) - fwdOf(yaw) * 5, .45f, .05f, r.tier == 1 ? 0x58c8ff : r.tier == 2 ? 0xffa838 : 0xff58d8);
      }
      r.dd = 0, r.charge = 0, r.tier = 0;
    } else if (!r.air) {
      r.charge += h * (.62f + .62f * std::max(0.f, r.st * r.dd)) * B.drift;
      int k = r.charge > TIER_T[3] ? 3 : r.charge > TIER_T[2] ? 2 : r.charge > TIER_T[1] ? 1 : 0;
      if (k > r.tier) r.tier = k, event(EV_CHARGE, r.id, r.p, k);
    }
  }

  // 曲がる
  F sf = smooth(0, 7, sp) * mix(1.f, .86f, sat((sp - 14) / 18)), w; // 速いほど、少し曲がりにくい
  if (r.dd) w = r.dd * (1.17f + .70f * r.st * r.dd) * B.drift * mix(.75f, 1.f, sat(sp / 18));
  else w = r.st * 1.42f * B.turn * sf;
  if (!t->loop && !r.air) w *= tightAt(r.s);
  if (r.air) w *= sky ? 0.f : r.dd ? .8f : .45f;
  if (r.off && r.boostT <= 0 && r.star <= 0) w *= .92f;
  if (r.v < -.1f) w = -w;
  if (r.train <= 0) r.dir = wrapA(r.dir - w * h); // yaw は左が +、右へ曲がると減る
  if (sky && r.train <= 0) { // 飛んでいる間は、ひとりでに道にそって進む(ハンドルは、車体を回すのに使う)
    F ls = r.s + r.v * .3f, wd = std::max(.4f, (t->loop ? t->at(ls).hw : Track::half(t->at(ls))) - .9f);
    r.dir = dampA(r.dir, t->yawAt(ls) - std::atan2(clampf(r.lane, -wd, wd) - r.d, std::max(8.f, r.v * .8f)), 3.2f, h);
  }
  F wantBody = r.dd ? -r.dd * (.40f + .22f * r.st * r.dd) : -r.st * .06f * sat(sp / 12);
  r.body = damp(r.body, wantBody, r.dd ? 7.f : 9.f, h);
  r.slide = damp(r.slide, r.dd ? -r.dd * r.v * (.085f - .05f * r.st * r.dd) : 0, 5, h); // 外へ少しふくらむ
  F gl = clampf(w * r.v / 9.8f, -1.2f, 1.2f);
  r.lean = damp(r.lean, r.state == RS_RUN ? (sky ? 0 : r.air ? r.lean * .92f : clampf(std::atan(gl) * .62f, -.62f, .62f)) : 0, 8.5f, h);

  // 速さ
  bool dash = r.boostT > 0;
  F mul = 1;
  if (r.off && !dash && r.star <= 0) mul *= .52f;
  if (r.surf == SF_FLOOD && !dash) mul *= .975f;
  if (r.wind > 0) mul *= .66f;
  if (r.star > 0) mul *= 1.13f;
  if (dash) {
    r.boostT -= sky ? h * .5f : h, mul *= r.boostK;
    if (r.boostT <= 0) r.boostT = 0, r.boostK = 1;
  }
  F lim = top * mul;
  if (r.dd && !dash) lim *= .985f;
  if (sky) { // 空中では、こいでもブレーキでも変わらない。遅いときだけ、少し足す
    if (run && !r.leap) r.v = damp(r.v, r.rampKind == 2 ? topBase * 1.12f : std::max(r.v, top * .98f), .9f, h);
  } else if (gas || (dash && run)) {
    F a = (dash ? 30.f : 11.2f * B.acc) * (1 - std::pow(sat(r.v / std::max(1.f, lim)), dash ? 3.f : 2.2f));
    if (r.v < 0) a = 24;
    if (r.v < lim) r.v = std::min(lim, r.v + a * h + (r.v > lim * .9f ? .8f * h : 0));
    else r.v = damp(r.v, lim, r.off ? 3.2f : 1.5f, h);
  } else if (run) {
    r.v = r.v > lim ? damp(r.v, lim, 1.7f, h) : approach(r.v, 0, (r.air ? .5f : 4.2f) * h);
  }
  if (brk && dash) { if (!t->loop) r.v = std::max(0.f, r.v - 13 * h); }
  else if (brk) {
    if (r.v > .3f) r.v = std::max(0.f, r.v - 24 * h);
    else if (!gas) r.v = std::max(-5.5f, r.v - 7 * h);
  }
  // 街の直角の角: 曲がりきれない速さのときは、手前で少し落とす
  if (!t->loop && !r.ai && run && !r.air && r.train <= 0) { F c = cornerV(r.s, 1.66f * B.drift, 22) * 1.12f; if (r.v > c) r.v = std::max(c, r.v - 27 * h); }
  // 前の人の後ろにつく(風よけ)
  if (run && !r.air && r.v > top * .72f && r.train <= 0) {
    bool in_ = false;
    V3 f = fwdOf(r.dir), rr = rightOf(r.dir);
    for (const Racer& o : R) {
      if (o.id == r.id || o.state != RS_RUN) continue;
      V3 v = o.p - r.p;
      F a = dot(v, f), b = dot(v, rr);
      if (a > 1.6f && a < 17 && std::fabs(b) < .75f + a * .045f && std::fabs(v.y) < 1.5f && o.v > topBase * .6f) in_ = true;
    }
    r.slipT = in_ ? r.slipT + h : std::max(0.f, r.slipT - h * 2.2f);
    if (r.slipT > 1.35f) r.slipT = 0, boost(r, 1.05f, 1.17f, 3), event(EV_SLIP, r.id, r.p);
  } else r.slipT = std::max(0.f, r.slipT - h * 2);
  r.slipFx = damp(r.slipFx, sat(r.slipT / 1.35f), 5, h);

  tricks(r, q, h);
  if (r.state != RS_FALL) ground(r, h), swing(r, h);
  else r.vy -= GRAV * h, r.p.y += r.vy * h, r.p += fwdOf(r.dir) * (r.v * h);
  if (r.state != RS_FALL) items(r, q, h);

  // 見た目: 車輪とペダル
  r.wheel += r.v * h / .335f;
  F cad = gas && !r.air && !r.dd ? 1.f : 0.f;
  r.pedal = damp(r.pedal, cad, 6, h);
  r.crank += h * r.pedal * clampf(r.v * .62f, 5.5f, 15.f) * (dash ? 1.15f : 1.f);
  r.prevBtn = q.btn;
}

// 地面・空中・壁
void Sim::ground(Racer& r, F h) {
  V3 mv = fwdOf(r.dir) * r.v + rightOf(r.dir) * r.slide + r.kick;
  r.kick = damp(r.kick, V3(), r.air ? 1.2f : 5.5f, h);
  F s0 = r.s;
  r.p.x += mv.x * h, r.p.z += mv.z * h;
  int i; F ss, d;
  t->locate(r.p, r.idx, 7, i, ss, d);
  r.idx = i, r.s = ss, r.d = d;
  if (nmv) movers(r, h);
  walls(r, h);
  F ds = t->diff(s0, r.s);
  if (std::fabs(ds) < 12) r.prog += ds;
  const Smp& e = t->s[r.idx];
  r.fl = e.fl;
  Ground g = t->ground(r.p + V3(0, .5f, 0), r.idx);
  // 切れ目や道の外では、足もとが遠い → 落ちる
  bool pit = !g.road && (e.fl & (FL_GAP | FL_BRIDGE));
  if (r.state == RS_CRASH) { // 転んでいる
    tumble(r, g, pit && t->loop, h);
    if (pit && t->loop && r.p.y < e.p.y - 5.5f) r.state = RS_FALL, r.stT = 0, event(EV_FALL, r.id, r.p);
  } else if (!t->loop && (e.fl & FL_GAP)) { // 行って終わりのコースの大ジャンプ: 道の点の高さが、飛ぶ線そのもの(だれも落ちない)
    F y = t->baseY(r.s, r.d);
    if (!r.leap) {
      r.leap = true, r.air = true, r.airT = 0, r.rampT = 0, r.rampKind = 2, r.vy = 0, r.lift = std::max(0.f, r.p.y - y), r.liftV = 2.4f;
      if (!r.fly) r.fly = true, takeoff(r);
    }
    r.airT += h, r.liftV -= 3.2f * h, r.lift = std::max(0.f, r.lift + r.liftV * h);
    if (r.state == RS_RUN) r.v = damp(r.v, std::max(topBase * 1.12f, std::min(r.v, topBase * 1.4f)), 1.6f, h);
    F y1 = y + r.lift;
    r.vy = damp(r.vy, clampf((y1 - r.p.y) / h, -14, 14), 30, h), r.p.y = y1;
  } else if (r.air) {
    r.leap = false;
    r.airT += h, r.vy -= (r.fly ? FLY_G : GRAV) * h, r.p.y += r.vy * h;
    bool down = r.p.y <= g.h;
    if (!down && r.fly && r.vy <= 0 && r.p.y < g.h + .6f && (r.aF != 0 || r.aS != 0 || r.aR != 0)) down = lowest(frameOf(r, 0, r.lean) * trickM(r), V3(r.p.x, g.h, r.p.z), g.n, true) <= 0; // 傾いていると、車輪のはしや頭が、先に地面につく
    if (down && r.vy <= 0 && !pit && !(r.fly && r.state == RS_RUN && touchdown(r))) { // 着地(転んだときは、ここを通らず、次から tumble が動かす)
      F imp = -r.vy;
      r.p.y = g.h, r.air = false, r.vy = 0, r.landT = 0;
      if (r.state == RS_RUN && imp > 2.4f && r.airT > .3f) event(EV_LAND, r.id, r.p, g.surf == SF_FLOOD, 0, imp);
      if (g.surf == SF_FLOOD && imp > 2.4f) for (int k = 0; k < 26; k++) { F a = rng.r(0, TAU), q = rng.r(1.5f, 4.5f); part(0, r.p, V3(std::cos(a) * q, rng.r(2, 6), std::sin(a) * q) + mv * .4f, .8f, .11f, 0xc8dcff, 190); }
      if (r.id == 0) cam.shake = std::max(cam.shake, sat(imp / 16) * .5f);
      r.fly = false, r.airT = 0;
    }
    if (pit && r.p.y < e.p.y - 5.5f && r.state != RS_FALL) r.state = RS_FALL, r.stT = 0, event(EV_FALL, r.id, r.p);
    if (r.p.y < (t->loop ? 0.f : e.p.y) - 14) r.state = RS_FALL, r.stT = 0;
  } else {
    F sl = 0; int kd = 0;
    bool onRamp = t->rampH(r.s, r.d, &sl, &kd) > 0;
    r.onT = onRamp ? r.onT + h : r.rampT < .1f ? r.onT : 0;
    if (onRamp) r.rampT = 0, r.rampKind = kd;
    if (kd == 2 && r.v < topBase * 1.05f && r.state == RS_RUN) r.v = std::min(topBase * 1.12f, r.v + 40 * h); // 大ジャンプの台は、勝手に加速する
    F next = r.p.y + (r.vy - GRAV * h) * h;
    if (pit || g.h < next - .03f) { // 地面が離れた → 飛ぶ
      r.air = true, r.airT = 0;
      if (r.rampT < .1f) {
        r.vy = r.rampKind == 2 ? clampf(r.vy, 8.8f, 9.4f) : clampf(r.vy, 7.2f, 7.8f) * clampf(r.v / 16, .5f, 1);
        F a = 0;
        while (a < 90 && (t->at(r.s + 3 + a).fl & FL_GAP)) a += 2; // 切れ目があれば、必ずとどく強さで飛ぶ
        if (a > 0) { r.v = std::max(r.v, topBase * .8f); F T = (a + 9) / r.v; r.vy = std::max(r.vy, (t->baseY(r.s + a + 9, r.d) + .8f - r.p.y) / T + .5f * FLY_G * T); }
        r.fly = true, takeoff(r);
      } else r.vy = std::min(r.vy, 2.f);
      r.p.y += r.vy * h;
    } else {
      F vy = (g.h - r.p.y) / h;
      r.vy = damp(r.vy, clampf(vy, -14, 14), 60, h), r.p.y = g.h;
    }
    r.surf = g.surf, r.off = !g.road || std::fabs(r.d) > e.hw + .15f;
    if (!pit && !(e.fl & FL_GAP)) r.safeS = r.s;
  }
  // 体の前後の傾き
  V3 f = fwdOf(r.dir);
  F pt = std::atan2(-dot(g.n, f), std::max(.3f, g.n.y)), pa = clampf(std::atan2(r.vy, std::max(6.f, r.v)) * (r.fly ? .5f : .8f), -.5f, .6f);
  if (r.air) pt = r.fly && !pit ? mix(clampf(pt, -.3f, .3f), pa, smooth(.05f, .5f, r.left)) : pa; // 着地の前に、道の傾きに合わせる
  r.pitch = damp(r.pitch, pt, r.air ? 5.f : 14.f, h);
  r.n = damp(r.n, r.air ? V3(0, 1, 0) : g.n, 10, h);
}

void Sim::walls(Racer& r, F h) {
  const Smp& e = t->s[r.idx];
  F R_ = .38f;
  // 丸い柱
  if (t->cw) {
    int cx = (int)((r.p.x - t->gx) / 8), cz = (int)((r.p.z - t->gz) / 8);
    if (cx >= 0 && cz >= 0 && cx < t->cw && cz < t->ch)
      for (int k : t->cell[cz * t->cw + cx]) {
        const Solid& q = t->solids[k];
        F dx = r.p.x - q.x, dz = r.p.z - q.z, D = std::sqrt(dx * dx + dz * dz), m = q.r + R_;
        if (D > m || D < 1e-3f) continue;
        V3 n(dx / D, 0, dz / D);
        r.p += n * (m - D);
        F vn = dot(fwdOf(r.dir) * r.v + r.kick, n);
        if (vn < 0) { r.kick += n * (-vn * .9f + 1), r.v *= .72f; if (r.wallT > .25f) event(EV_WALL, r.id, r.p, 0, 0, -vn); r.wallT = 0; }
      }
  }
  bool wl = e.fl & FL_WALL_L, wr = e.fl & FL_WALL_R;
  F lo = Track::lo(e, R_), hi = Track::hi(e, R_);
  if (!t->loop) t->edge(r.s, R_, lo, hi);
  if (!wl) lo = -1e9f;
  if (!wr) hi = 1e9f;
  if (r.d >= lo && r.d <= hi) return;
  F sd = r.d > hi ? 1.f : -1.f, over = sd > 0 ? r.d - hi : lo - r.d, rl = std::sqrt(e.r.x * e.r.x + e.r.z * e.r.z);
  V3 rt(e.r.x / rl, 0, e.r.z / rl);
  r.p -= rt * (sd * over), r.d = sd > 0 ? hi : lo;
  V3 vel = fwdOf(r.dir) * r.v + rightOf(r.dir) * r.slide + r.kick;
  F vn = dot(vel, rt) * sd, w = 0; // 壁へ向かう速さ・壁の線の、道の向きからのずれ(1m 進む間に右へ何m)
  if (!t->loop) { // 斜めに寄ってくる柵: 当たったら、柵の向きにそって曲がる
    const Smp &p = t->s[t->wrap(r.idx - 1)], &q = t->s[t->wrap(r.idx + 1)];
    w = clampf((sd > 0 ? Track::hi(q, R_) - Track::hi(p, R_) : Track::lo(q, R_) - Track::lo(p, R_)) / (2 * t->ds), -.7f, .7f);
    if (vn - sd * w * dot(vel, fwdOf(t->yawAt(r.s))) <= 0) return;
  } else if (vn <= 0) return;
  F yaw = t->yawAt(r.s) - std::atan(w), a = wrapA(r.dir - yaw);
  bool rev = std::fabs(a) > PI / 2;
  F base = rev ? wrapA(yaw + PI) : yaw, rel = wrapA(r.dir - base);
  F hard = sat(vn / 14);
  if (hard > .16f) {
    r.v *= 1 - .42f * hard, r.dir = wrapA(base - rel * .28f), r.kick = rt * (-sd * (2.0f + vn * .32f));
    if (r.dd && hard > .35f) r.dd = 0, r.charge = 0, r.tier = 0;
    if (r.wallT > .22f) {
      event(EV_WALL, r.id, r.p, 1, 0, vn);
      if (r.id == 0) cam.shake = std::max(cam.shake, hard * .7f);
    }
    for (int i = 0; i < 8; i++) part(1, r.p + rt * (sd * .35f) + V3(0, .7f, 0), vel * .35f - rt * (sd * rng.r(1, 4)) + V3(0, rng.r(0, 3), 0), .4f, .035f, 0xffd890);
  } else { // こする
    r.v *= 1 - .5f * h, r.dir = wrapA(r.dir - rel * std::min(1.f, 9 * h)), r.kick -= rt * dot(r.kick, rt);
    if (rng.f() < h * 60) part(1, r.p + rt * (sd * .35f) + V3(0, .5f, 0), vel * .4f - rt * (sd * rng.r(.5f, 2.5f)) + V3(0, rng.r(0, 2), 0), .3f, .03f, 0xffd890);
  }
  r.wallT = 0;
}

// 選手どうしのぶつかり合い
void Sim::pairs(F h) {
  // 投げ出されて道に寝ている乗り手の上は、走らない: 横へ押し出す
  for (const Racer& a : R) {
    if (a.state != RS_CRASH || a.limp < .3f) continue;
    V3 m = a.p + fwdOf(a.dir) * a.bz + rightOf(a.dir) * a.bx, f = fwdOf(a.dir), rt = rightOf(a.dir);
    for (Racer& b : R) {
      if (b.id == a.id || b.state == RS_FALL || b.p.y - a.p.y > 1.4f) continue;
      V3 v = b.p - m;
      F lx = dot(v, rt), lz = dot(v, f);
      if (std::fabs(lx) < .8f && std::fabs(lz) < 1.5f) b.p += rt * ((lx < 0 ? -1.f : 1.f) * (.8f - std::fabs(lx)) * std::min(1.f, 14 * h));
    }
  }
  for (int i = 0; i < NR; i++)
    for (int j = i + 1; j < NR; j++) {
      Racer &a = R[i], &b = R[j];
      if (a.state == RS_FALL || b.state == RS_FALL) continue;
      V3 v = b.p - a.p;
      if (std::fabs(v.y) > 1.5f) continue;
      // 自転車は細長い: 前後 0.85m、左右 0.42m のだ円
      F y = a.dir, c = std::cos(y), s = std::sin(y), lx = -v.x * c + v.z * s, lz = v.x * s + v.z * c;
      const F RX = .86f, RZ = 1.72f;
      F q = lx * lx / (RX * RX) + lz * lz / (RZ * RZ);
      if (q >= 1 || q < 1e-6f) continue;
      F k = 1 / std::sqrt(q) - 1;
      V3 push = rightOf(y) * (lx * k) + fwdOf(y) * (lz * k * .35f);
      bool sa = a.star > 0 || a.train > 0, sb = b.star > 0 || b.train > 0;
      if (sa != sb) { if (hit(sa ? b : a, 1, sa ? a.id : b.id, I_HELM)) event(EV_BUMP, i, a.p, j); continue; }
      F wa = BIKES[a.bike].weight * (a.boostT > 0 ? 1.4f : 1.f), wb = BIKES[b.bike].weight * (b.boostT > 0 ? 1.4f : 1.f), fa = wb / (wa + wb);
      push *= std::min(1.f, 14 * h);
      a.p -= push * fa, b.p += push * (1 - fa);
      F side = lx > 0 ? 1.f : -1.f;
      F rv = std::fabs(a.v - b.v) * .1f + 1.6f;
      if (a.bumpT <= 0 || b.bumpT <= 0) {
        V3 rr = rightOf(y);
        a.kick -= rr * (side * rv * fa * 1.5f), b.kick += rr * (side * rv * (1 - fa) * 1.5f);
        if (a.bumpT <= 0 && b.bumpT <= 0) event(EV_BUMP, i, (a.p + b.p) * .5f, j, 0, rv);
        a.bumpT = b.bumpT = .35f;
      }
      // 前後にぶつかったら、後ろの人が少し遅く、前の人が少し速く
      if (lz > .6f && a.v > b.v) { F m = (a.v - b.v) * std::min(1.f, 6 * h); a.v -= m * fa, b.v += m * (1 - fa) * .6f; }
      else if (lz < -.6f && b.v > a.v) { F m = (b.v - a.v) * std::min(1.f, 6 * h); b.v -= m * (1 - fa), a.v += m * fa * .6f; }
    }
}

void Sim::ranks() {
  for (int i = 1; i < NR; i++)
    for (int j = i; j > 0; j--) {
      const Racer &a = R[order[j - 1]], &b = R[order[j]];
      bool sw = a.fin != b.fin ? b.fin : a.fin ? b.finT < a.finT : b.prog > a.prog;
      if (!sw) break;
      std::swap(order[j - 1], order[j]);
    }
  for (int i = 0; i < NR; i++) {
    Racer& r = R[order[i]];
    if (r.rank != i && r.id == 0 && time > 1) event(EV_RANK, 0, r.p, i, r.rank);
    r.rank = i;
  }
}

void Sim::step(F D) {
  if (!t) return;
  D = clampf(D, 0, .1f);
  int n = std::max(1, (int)std::ceil(D * 120 - 1e-3f));
  F h = D / n;
  phT += D;
  if (phase == 0) { // 紹介: カメラだけ動く
    if (phT > 9.0f || (phT > .6f && (in.btn & (B_GAS | B_ITEM | B_DRIFT)))) phase = 1, phT = 0, time = -4.0f, cam.init = false;
  }
  for (int k = 0; k < n; k++) {
    for (int i = 0; i < nmv; i++) mv[i].s += mv[i].v * h;
    if (phase >= 1) {
      F t0 = time;
      time += h;
      for (int c = 3; c >= 1; c--) if (t0 < -c && time >= -c) event(EV_COUNT, -1, R[0].p, c);
      if (t0 < 0 && time >= 0) {
        phase = 2, phT = 0, event(EV_GO, -1, R[0].p);
        for (Racer& r : R) {
          F g = r.gasFrom;
          if (g > -2.02f && g < -1.45f) boost(r, 1.5f, 1.34f, 5);
          else if (g > -3.f && g <= -2.02f) { if (!r.ai) r.stall = 1.0f, event(EV_STALL, r.id, r.p); }
          else if (g >= -1.45f && g < -.05f) boost(r, .75f, 1.22f, 5);
        }
      }
      if (time > 0) race += h;
      for (Racer& r : R) {
        Input q = r.ai || (r.fin && r.id == 0) || demo ? think(r, h) : in;
        racer(r, q, h);
        if (time > 0 && r.state != RS_FALL) pickups(r);
      }
      pairs(h), ents(h), ranks();
      // 周回とゴール
      for (Racer& r : R) {
        int lp = (int)std::floor(r.prog / t->lapLen());
        if (lp > r.lap && !r.fin && r.prog > 0) {
          F lt = race - r.lapT0;
          if (r.lap < 8) r.lapTimes[r.lap] = lt;
          if (r.best <= 0 || lt < r.best) r.best = lt;
          r.lapT0 = race, r.lap = lp;
          if (lp >= laps) {
            r.fin = true, r.finT = race, r.cheer = 1;
            event(EV_FINISH, r.id, r.p, r.rank);
            if (r.id == 0 && phase == 2) phase = 3, phT = 0;
          } else event(EV_LAP, r.id, r.p, lp + 1, lp + 1 == laps);
        }
        // 逆走
        F a = wrapA(r.dir - t->yawAt(r.s));
        r.wrongT = std::fabs(a) > 2.0f && r.v > 3 && time > 0 ? r.wrongT + h : 0, r.wrong = r.wrongT > .8f;
      }
      if (phase == 3) {
        bool all = true;
        for (const Racer& r : R) all = all && r.fin;
        if (all || phT > 24) phase = 4, phT = 0, event(EV_ALLDONE, -1, R[0].p);
      }
    }
    fx(h);
  }
  // 遠くの稲光
  thunder -= D, flash = std::max(0.f, flash - D * 2.6f);
  if (thunder < 0 && !t->dry) thunder = rng.r(11, 26), flash = rng.r(.5f, 1.f), event(EV_THUNDER, -1, R[0].p, 0, 0, flash);
  camera(D);
}
