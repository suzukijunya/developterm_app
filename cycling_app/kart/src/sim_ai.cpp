// 相手の頭: 走る線を選ぶ・曲がりで滑る・アイテムを使う
#include "sim.h"

Input Sim::think(Racer& r, F h) {
  Input q;
  if (time < 0) {
    if (time >= r.gasFrom) q.btn |= B_GAS;
    return q;
  }
  const BikeDef& B = BIKES[r.bike];
  bool me = r.id == 0;
  // 腕の差はそのまま出す。ただし、自分から離れすぎた人だけ、速さを少し変える(前へ離れた人は待ち、うしろへ離れた人は追う)
  F gap = (F)(R[0].prog - r.prog);
  if (r.fin) r.aiMul = damp(r.aiMul, .44f, .9f, h); // ゴールのあとは、流して走る
  else if (me) r.aiMul = 1;
  else {
    static const F LO[3] = {.13f, .09f, .055f}, HI[3] = {.01f, .025f, .045f};
    static const F LO2[3] = {.26f, .19f, .13f}, HI2[3] = {.02f, .045f, .07f}; // 長いコースでは、離れすぎないように強めに
    if (!t->far_) r.aiMul = 1 - std::min(LO[cls], std::max(0.f, -gap - 20) * .0015f) + std::min(HI[cls], std::max(0.f, gap - 50) * .0006f);
    else r.aiMul = 1 - std::min(LO2[cls], std::max(0.f, -gap - 14) * .0026f) + std::min(HI2[cls], std::max(0.f, gap - 40) * .0010f);
  }
  if (r.fly && r.air && r.state == RS_RUN) { // ジャンプ台から飛んでいる間は、技だけ
    thinkAir(r, q), r.aiDrift = false, r.stuckT = 0;
    if (r.trail) q.btn |= B_ITEM;
    return q;
  }
  r.laneT -= h;
  if (r.laneT <= 0) r.laneT = rng.r(1.6f, 4.0f), r.laneO = rng.r(-2.3f, 2.3f);
  bool open = !t->loop;
  F v = std::max(4.f, r.v), tight = 0;
  if (open) for (int i = 0; i < 10; i++) tight = std::max(tight, smooth(.018f, .05f, std::fabs(t->lineK[t->wrap((int)((r.s + i * 4) / t->ds))])));
  F L = mix(5.5f + v * .40f, 2.4f + v * .24f, tight), ls = r.s + L;
  const Smp& e = t->at(ls);
  F want = mix(t->lineAt(ls) * .86f + r.laneO * .55f, t->lineAt(ls), tight);
  bool pull = false, hurry = false;
  // アイテムの箱・ダッシュ板・コインをめざす
  if (!r.fin && tight < .6f) {
    if (!r.item[1] && r.roul <= 0) {
      F bd = 99;
      for (const Spot& b : t->boxes) {
        F a = t->diff(r.s, b.s);
        if (a < 3 || a > 38 || (b.t > 0 && a < 20)) continue;
        F c = std::fabs(b.d - r.d) + std::fabs(b.d - want) * .4f + hashf((int)b.d * 7 + r.id, r.lap) * 2.2f;
        if (c < bd && std::fabs(b.d - r.d) < 1.5f + a * .28f) bd = c, want = b.d, pull = true;
      }
    }
    if (!pull) for (const Pad& p : t->pads) {
      F a = t->diff(r.s, p.s);
      if (a > 3 && a < 42 && std::fabs(p.d - r.d) < 1.0f + a * .24f && hashf(r.id * 3 + (int)p.s, r.lap) < .45f + .2f * cls) want = p.d, pull = true;
    }
    if (!pull && r.coins < 10) for (const Spot& c : t->coins) {
      F a = t->diff(r.s, c.s);
      if (c.t <= 0 && a > 3 && a < 24 && std::fabs(c.d - r.d) < .8f + a * .13f && hashf(r.id * 5 + (int)(c.s / 40), r.lap) < .5f) { want = c.d, pull = true; break; }
    }
  }
  // 前の物・遅い人をよける
  F av = 0;
  for (const Ent& o : E) {
    if (!o.type || o.type >= 100 || o.type == I_COMET || r.star > 0) continue;
    F a = t->diff(r.s, o.s), dd = o.d - r.d;
    if (a > 0 && a < 17 && std::fabs(dd) < 1.5f && hashf(r.id * 11 + (int)o.s, 3) < .62f + .13f * cls) av += (dd > 0 ? -1.f : 1.f) * (1.8f - std::fabs(dd));
  }
  for (const Racer& o : R) {
    if (o.id == r.id) continue;
    F a = t->diff(r.s, o.s), dd = o.d - r.d;
    if (o.state == RS_CRASH) { // 転んでいる選手と、その自転車
      for (int k = 0; k < 2; k++) { F a2 = a + (k ? o.bz : 0), d2 = dd + (k ? o.bx : 0); if (a2 > 0 && a2 < 26 && std::fabs(d2) < 1.3f) av += (d2 > 0 ? -1.f : 1.f) * (1.8f - std::fabs(d2)); }
      continue;
    }
    if (a > .3f && a < 6.5f && std::fabs(dd) < .95f && o.v < r.v + .5f) av += (dd > 0 ? -1.f : 1.f) * (1.25f - std::fabs(dd));
    else if (std::fabs(a) < 1.8f && std::fabs(dd) < 1.15f) av += (dd > 0 ? -1.f : 1.f) * .6f;
  }
  r.avoid = damp(r.avoid, clampf(av, -2.4f, 2.4f), 5, h);
  F lim = std::max(.6f, e.hw - .9f), cap = 1e9f;
  if (e.fl & FL_GAP) lim = 3;
  if (t->at(r.s + 14).fl & FL_GAP) lim = 4;
  F mg = open ? Track::gapOf(e) - .06f : 0, lo = open ? Track::lo(e, mg) : -lim, hi = open ? Track::hi(e, mg) : lim;
  want = clampf(want + r.avoid, lo, hi);
  if (open) cap = openLane(r, want, lo, hi, hurry), want = clampf(want, lo, hi);
  r.lane = damp(r.lane, want, open ? std::max(mix(2.1f, 12.f, tight), hurry ? 5.5f : pull ? 3.2f : 0.f) : pull ? 3.2f : 2.1f, h);
  V3 to = t->pos(ls, r.lane) - r.p;
  F err = wrapA(r.dir - std::atan2(to.x, to.z)); // + なら、右へ曲がる
  F dl = std::max(3.f, std::sqrt(to.x * to.x + to.z * to.z)), w = 2 * v * std::sin(clampf(err, -1.5f, 1.5f)) / dl;
  // 先の曲がり具合
  F km = 0, k1 = 0, tk = open ? tightAt(r.s) : 1.f;
  for (int i = 0; i < 6; i++) { F k = t->at(r.s + 7 + i * 5.5f).k; km += k / 6; if (i < 2) k1 += k / 2; }
  F sf = smooth(0, 7, v) * mix(1.f, .86f, sat((v - 14) / 18));
  // 滑って曲がる
  bool can = r.state == RS_RUN && !r.off && r.train <= 0 && v > 13 && !r.fin && !hurry;
  if (r.aiDrift) {
    int s = r.dd ? r.dd : (r.aiTier & 8) ? -1 : 1;
    q.btn |= B_DRIFT;
    if (r.dd) {
      F inn = (w * r.dd / (B.drift * mix(.75f, 1.f, sat(v / 18)) * tk) - 1.17f) / .70f;
      q.steer = r.dd * clampf(inn, -1, 1);
      int tier = r.aiTier & 7;
      bool out = km * r.dd < .010f || err * r.dd < -.30f;
      if ((out && (r.tier >= 1 || err * r.dd < -.22f)) || r.tier >= tier || !can || std::fabs(err) > .8f) r.aiDrift = false, q.btn &= ~B_DRIFT, r.thinkT = .5f;
    } else {
      q.steer = s * 1.f;
      if (r.hopT > .65f || !can) r.aiDrift = false, q.btn &= ~B_DRIFT, r.thinkT = .4f;
    }
  } else {
    q.steer = clampf(w / (1.42f * B.turn * std::max(.25f, sf) * tk), -1, 1);
    r.thinkT -= h;
    if (can && !r.air && r.thinkT <= 0 && std::fabs(km) > .0205f && km * k1 > 0 && err * km > -.02f && t->rampH(r.s + 8, r.d) <= 0) {
      r.aiDrift = true, q.btn |= B_DRIFT;
      r.aiTier = (cls == 0 ? 1 : 2 + (rng.f() < .3f * cls)) | (km < 0 ? 8 : 0);
      q.steer = km > 0 ? 1.f : -1.f;
    }
  }
  q.btn |= B_GAS;
  // 曲がりきれないときは、少しゆるめる
  F need = std::fabs(k1) * v;
  if (!r.dd && need > 1.35f * B.turn * tk && r.boostT <= 0) q.btn &= ~B_GAS;
  if (std::fabs(err) > 1.0f && v > 10) q.btn &= ~B_GAS, q.btn |= B_BRAKE;
  if (r.v > cap) { q.btn &= ~B_GAS; if (r.v > cap * 1.05f + .2f) q.btn |= B_BRAKE; }
  // 引っかかったら、もどす
  r.stuckT = r.state == RS_RUN && r.v < 3 && time > 2 && !(open && (r.fin || cap < 3)) ? r.stuckT + h : 0;
  if (r.stuckT > 2.2f) r.stuckT = 0, rescue(r);
  if (!r.fin && r.state == RS_RUN) thinkItem(r, q, cap < 34 || hurry ? .02f : km, h); // 角や車の手前では、ダッシュを使わない
  return q;
}

void Sim::thinkItem(Racer& r, Input& q, F km, F h) {
  if (!r.item[0]) { r.itemW = std::max(r.itemW, .5f); return; }
  r.itemW -= h;
  bool prev = r.prevBtn & B_ITEM;
  if (r.trail) { // 後ろに持っている間は押したまま
    q.btn |= B_ITEM;
    if (r.itemW > 0) return;
  } else if (r.itemW > 0) return;
  // まわりの人
  F ahead = 99, behind = 99, aAng = 9; int at = -1;
  for (const Racer& o : R) {
    if (o.id == r.id || o.state == RS_FALL) continue;
    F a = (F)(o.prog - r.prog);
    if (t->loop) a -= std::floor(a / t->len + .5f) * t->len;
    if (a > 0 && a < ahead) { ahead = a, at = o.id; V3 v = o.p - r.p; aAng = std::fabs(wrapA(std::atan2(v.x, v.z) - r.dir)); }
    if (a < 0 && -a < behind) behind = -a;
  }
  bool spare = at == 0 && (mercy > 0 || (cls == 0 && std::sin(race * .21f + r.id * 2.4f) < .3f)); // やられた直後の人は、ねらわない(ゆったりでは、ねらう時間も短い)
  bool fire = false;
  switch (r.item[0]) {
    case I_GEL: case I_GEL3: fire = std::fabs(km) < .014f && r.boostT <= .05f && !r.air; break;
    case I_IMO: fire = r.boostT < .25f; break;
    case I_CONE: case I_CONE3: fire = behind < 12; break;
    case I_BOTTLE: case I_BOTTLE3: fire = r.item[0] == I_BOTTLE3 && !r.orbit ? true : ahead < 27 && aAng < .10f && !spare; break;
    case I_FIRE: fire = ahead < 60 && r.rank > 0 && !spare; break;
    case I_BUBBLE: fire = ahead > 7 && ahead < 21 && aAng < .25f && !spare; break;
    case I_BELL: fire = (ahead < 7 && !spare) || behind < 6; break;
    default: fire = true;
  }
  bool hold = r.item[0] == I_CONE || r.item[0] == I_BOTTLE || r.item[0] == I_FIRE;
  if (hold && !r.trail) { // まず後ろに持つ
    if (!prev) q.btn |= B_ITEM, r.itemW = fire ? .12f : rng.r(.8f, 2.5f);
    return;
  }
  if (hold) {
    if (fire || r.itemW < -9) q.btn &= ~B_ITEM, r.itemW = rng.r(1.f, 3.f);
    else q.btn |= B_ITEM;
    return;
  }
  if (fire && !prev) q.btn |= B_ITEM, r.itemW = r.item[0] == I_IMO ? .75f : r.item[0] == I_GEL3 ? rng.r(1.4f, 3.2f) : r.item[0] == I_BOTTLE3 ? rng.r(.7f, 2.f) : rng.r(.6f, 2.f);
  else if (r.itemW < -14 && !prev) q.btn |= B_ITEM, r.itemW = 1;
}
