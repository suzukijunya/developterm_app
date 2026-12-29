// アイテム: 引く・持つ・使う・飛ぶ・当たる
#include "sim.h"

// 順位ごとの出やすさ(1位は守り、うしろの人ほど強い物)
static const uint8_t ODDS[5][I_N] = {
    // -  GEL G3 BOT B3 FIRE CONE C3 IMO BELL BUB HELM TRN WIND COM COIN
    {0, 8, 0, 14, 0, 2, 32, 8, 0, 6, 2, 0, 0, 0, 0, 28},
    {0, 18, 4, 22, 6, 13, 14, 8, 0, 5, 5, 0, 0, 0, 0, 10},
    {0, 18, 12, 9, 10, 20, 4, 5, 5, 4, 9, 5, 0, 1, 2, 3},
    {0, 8, 22, 2, 8, 15, 0, 2, 13, 3, 8, 13, 4, 5, 6, 0},
    {0, 0, 22, 0, 3, 7, 0, 0, 19, 1, 3, 21, 19, 9, 7, 0},
};

int Sim::roll(const Racer& r) {
  int k = r.rank == 0 ? 0 : r.rank == 1 ? 1 : r.rank < 4 ? 2 : r.rank < 6 ? 3 : 4;
  // 先頭にぴったりついているときは、強すぎる物を出さない
  F gap = (F)(R[order[0]].prog - r.prog);
  if (k >= 3 && gap < 45) k = 2;
  int w[I_N], sum = 0;
  for (int i = 0; i < I_N; i++) {
    w[i] = ODDS[k][i];
    if ((i == I_WIND || i == I_COMET) && (bigT > 0 || time < 25)) w[i] = 0;
    if (i == I_TRAIN && time < 15) w[i] = 0;
    sum += w[i];
  }
  int q = rng.i(sum);
  for (int i = 0; i < I_N; i++) if ((q -= w[i]) < 0) return i;
  return I_GEL;
}

void Sim::give(Racer& r, int it) {
  int k = r.item[0] || (r.roul > 0 && r.roulSlot == 0) ? 1 : 0;
  if (k == 1 && (r.item[1] || r.roul > 0)) return;
  r.roulTo = it, r.roulSlot = k, r.roul = r.ai ? 1.6f : 2.9f;
}

static void shift(Racer& r) {
  r.item[0] = r.item[1], r.cnt[0] = r.cnt[1], r.item[1] = 0, r.cnt[1] = 0;
  if (r.roul > 0 && r.roulSlot == 1) r.roulSlot = 0;
  r.orbit = 0;
}

void Sim::items(Racer& r, const Input& q, F h) {
  int press = q.btn & ~r.prevBtn, rel = r.prevBtn & ~q.btn;
  r.orbitA += h * 4.6f;
  if (r.roul > 0) {
    if ((press & B_ITEM) && !r.ai && r.roul < 1.9f && !r.item[0]) r.roul = std::min(r.roul, .02f); // 早めに止める
    r.roul -= h;
    if (r.roul <= 0) {
      r.roul = 0, r.item[r.roulSlot] = r.roulTo;
      r.cnt[r.roulSlot] = r.roulTo == I_GEL3 || r.roulTo == I_BOTTLE3 || r.roulTo == I_CONE3 ? 3 : 1;
      event(EV_ITEM, r.id, r.p, r.roulTo, r.roulSlot);
      r.itemW = rng.r(1.2f, 4.5f);
      return;
    }
  }
  if (r.state != RS_RUN || time < 0) return;
  // 後ろに持つ(押している間)→ はなすと使う
  bool holdable = r.item[0] == I_CONE || r.item[0] == I_BOTTLE || r.item[0] == I_FIRE;
  if ((press & B_ITEM) && r.item[0]) {
    if (holdable) r.trail = r.item[0];
    else use(r, q.btn & B_BACK, q.btn & B_UP);
  } else if ((rel & B_ITEM) && holdable && r.trail) use(r, q.btn & B_BACK, q.btn & B_UP);
  if (r.item[0] == I_IMO && r.cnt[0] == 0 && r.imo <= 0) shift(r); // 焼きいもの時間切れ
}

Ent* Sim::add(int type, int owner, V3 p) {
  Ent* b = nullptr;
  for (Ent& e : E) {
    if (!e.type) { b = &e; break; }
    if (e.type == I_CONE && (!b || e.t > b->t)) b = &e; // いっぱいなら、いちばん古いコーンを消す
  }
  if (!b) return nullptr;
  *b = Ent(), b->type = type, b->owner = owner, b->p = p;
  int i; F s, d;
  t->locate(p, owner >= 0 ? R[owner].idx : 0, owner >= 0 ? 8 : t->n, i, s, d);
  b->idx = i, b->s = s, b->d = d;
  return b;
}

void Sim::use(Racer& r, bool back, bool up) {
  int it = r.item[0];
  V3 f = fwdOf(r.dir);
  r.useT = 0;
  event(EV_USE, r.id, r.p, it);
  switch (it) {
    case I_GEL: case I_GEL3: boost(r, 1.35f, 1.36f, 6); break;
    case I_IMO: if (r.cnt[0] == 1) r.imo = 7.0f, r.cnt[0] = 0; boost(r, 1.0f, 1.34f, 6); return;
    case I_CONE: case I_CONE3: {
      Ent* e = add(I_CONE, r.id, r.p + f * (up ? 1.4f : -1.5f) + V3(0, .3f, 0));
      if (e) { e->yaw = r.dir; if (up) e->v = r.v + 15, e->vy = 8.5f; else e->v = r.v * .15f, e->vy = 1.5f; e->st = 1; }
      event(EV_THROW, r.id, r.p, I_CONE, up);
      break;
    }
    case I_BOTTLE: case I_BOTTLE3: {
      if (it == I_BOTTLE3 && !r.orbit) { r.orbit = 3; return; }
      Ent* e = add(I_BOTTLE, r.id, r.p + f * (back ? -1.5f : 1.6f) + V3(0, .2f, 0));
      if (e) e->yaw = back ? wrapA(r.dir + PI) : r.dir, e->v = back ? 32.f : std::max(44.f, r.v + 17), e->n = 0;
      if (it == I_BOTTLE3) r.orbit--;
      event(EV_THROW, r.id, r.p, I_BOTTLE, back);
      break;
    }
    case I_FIRE: {
      Ent* e = add(I_FIRE, r.id, r.p + f * (back ? -1.5f : 1.6f) + V3(0, .25f, 0));
      if (e) {
        e->yaw = back ? wrapA(r.dir + PI) : r.dir, e->v = back ? 24.f : std::max(41.f, r.v + 12), e->st = back;
        e->target = !back && r.rank > 0 ? order[r.rank - 1] : -1;
      }
      event(EV_THROW, r.id, r.p, I_FIRE, back);
      break;
    }
    case I_BUBBLE: {
      Ent* e = add(I_BUBBLE, r.id, r.p + f * (back ? -1.5f : 1.4f) + V3(0, .9f, 0));
      if (e) e->yaw = r.dir, e->v = back ? r.v - 6 : r.v + 15, e->vy = back ? 3.f : 8.5f, e->st = 1;
      event(EV_THROW, r.id, r.p, I_BUBBLE, back);
      break;
    }
    case I_BELL: {
      Ent* e = add(101, r.id, r.p + V3(0, .8f, 0));
      (void)e;
      event(EV_BELL, r.id, r.p);
      break;
    }
    case I_HELM: r.star = 7.6f, r.wind = 0; break;
    case I_TRAIN: r.train = 4.2f + .38f * r.rank, r.wind = 0, r.dd = 0; break;
    case I_WIND: {
      bigT = 28;
      for (Racer& o : R) if (o.id != r.id && o.rank < r.rank && o.star <= 0 && o.train <= 0 && !o.fin) o.wind = 3.6f + .45f * (r.rank - o.rank), o.trail = 0;
      event(EV_WIND, r.id, r.p);
      break;
    }
    case I_COMET: {
      bigT = 28;
      Ent* e = add(I_COMET, r.id, r.p + V3(0, 3, 0));
      if (e) e->target = order[0], e->yaw = r.dir, e->v = 62;
      break;
    }
    case I_COINS: r.coins = std::min(10, r.coins + 3), r.coinT = 0, boost(r, .35f, 1.12f, 6), event(EV_COIN, r.id, r.p, 3); break;
  }
  r.trail = 0;
  if (--r.cnt[0] <= 0) shift(r);
}

void Sim::blast(V3 p, F rad, int by, int item) {
  event(EV_BOOM, by, p, item, 0, rad);
  for (Racer& o : R) {
    V3 v = o.p - p;
    F D = len(v);
    if (D < rad && !o.fin) hit(o, D < rad * .75f, by, item);
  }
  for (Ent& e : E) if (e.type && e.type < 100 && len(e.p - p) < rad && e.type != I_COMET) e.type = 0;
  for (int i = 0; i < 70; i++) {
    F a = rng.r(0, TAU), q = rng.r(2, 9);
    part(5, p + V3(0, .5f, 0), V3(std::cos(a) * q, rng.r(1, 9), std::sin(a) * q), rng.r(.7f, 1.5f), rng.r(.08f, .3f), item == I_COMET ? 0x9fd8ff : 0xffffff, 235);
  }
  F d = len(R[0].p - p);
  if (d < 25) cam.shake = std::max(cam.shake, (1 - d / 25) * 1.1f);
}

// 守り: 後ろに持っている物・まわりを回るボトルが、身代わりになる
static bool shield(Racer& r) {
  if (r.trail) { r.trail = 0; r.cnt[0] = 0; shift(r); return true; }
  if (r.orbit > 0) { r.orbit--; if (--r.cnt[0] <= 0) shift(r); return true; }
  return false;
}

void Sim::ents(F h) {
  bigT = std::max(0.f, bigT - h), mercy = std::max(0.f, mercy - h);
  if (R[0].state != RS_RUN) mercy = 5.5f;
  F wn = 0; int wt = 0;
  for (Ent& e : E) {
    if (!e.type) continue;
    e.t += h;
    V3 f = fwdOf(e.yaw);
    if (e.type == 101) { // ベルの輪
      F rad = 1 + e.t * 24;
      e.h = rad, e.p = R[e.owner].p + V3(0, .7f, 0);
      for (Racer& o : R) if (o.id != e.owner && len(o.p - e.p) < rad) hit(o, 0, e.owner, I_BELL);
      for (Ent& o : E) if (o.type && o.type < 100 && len(o.p - e.p) < rad) { o.type = 0; for (int i = 0; i < 10; i++) part(4, o.p, V3(rng.r(-3, 3), rng.r(0, 4), rng.r(-3, 3)), .5f, .08f, 0xffe08a); }
      if (e.t > .42f) e.type = 0;
      continue;
    }
    if (e.type == I_COMET) { // 先頭の人をめざして飛ぶ
      if (e.target < 0 || R[e.target].fin) e.target = order[0];
      Racer& o = R[e.target];
      F gap = t->diff(e.s, o.s);
      if (gap < 0 && t->loop) gap += t->len;
      if (e.st == 0) {
        e.s = t->wrapS(e.s + e.v * h);
        V3 q = t->pos(e.s, 0, 4.2f);
        e.p = damp(e.p, q, 8, h), e.yaw = t->yawAt(e.s);
        if (gap < 14 || e.t > 25) e.st = 1, e.h = 0;
      } else {
        e.h += h;
        F a = e.h * 7, rr = std::max(0.f, 2.6f - e.h * 1.5f);
        V3 q = o.p + V3(std::cos(a) * rr, 3.4f * std::max(0.f, 1 - std::max(0.f, e.h - .9f) / .55f) + .4f, std::sin(a) * rr);
        e.p = damp(e.p, q, 14, h);
        if (e.h > 1.5f) { V3 p = e.p; int by = e.owner; e.type = 0; blast(p, 5.4f, by, I_COMET); continue; }
      }
      if (e.target == 0 && gap < 160) wn = std::max(wn, sat(1 - gap / 160)), wt = I_COMET;
      part(4, e.p, V3(rng.r(-1, 1), rng.r(-1, 1), rng.r(-1, 1)), .6f, .16f, 0x78c8ff);
      continue;
    }
    if (e.type == I_FIRE) { // ねずみ花火: 前の人を追う
      F want = e.yaw;
      if (e.st == 0) {
        bool near = false;
        if (e.target >= 0) {
          Racer& o = R[e.target];
          F gap = t->diff(e.s, o.s);
          if (gap > -3 && gap < 20 && std::fabs(o.p.y - e.p.y) < 3) { V3 v = o.p + fwdOf(o.dir) * (o.v * .12f) - e.p; want = std::atan2(v.x, v.z), near = true; }
          if (e.target == 0 && gap > 0 && gap < 70) wn = std::max(wn, sat(1 - gap / 70)), wt = I_FIRE;
        }
        if (!near) { V3 v = t->pos(e.s + 8, t->lineAt(e.s + 8)) - e.p; want = std::atan2(v.x, v.z); }
        e.yaw = dampA(e.yaw, want, near ? 7.5f : 11.f, h);
      }
      e.spin += h * 20;
      if (rng.f() < h * 90) part(1, e.p + V3(0, .25f, 0), f * -4 + V3(rng.r(-3, 3), rng.r(1, 5), rng.r(-3, 3)), .45f, .035f, rng.f() < .5f ? 0xffb050 : 0xff5a78);
      if (e.t > 14) { e.type = 0; continue; }
    } else if (e.type == I_BOTTLE) {
      e.spin += h * 18;
      if (rng.f() < h * 60) part(0, e.p + V3(0, .2f, 0), f * -3 + V3(rng.r(-1, 1), rng.r(1, 3), rng.r(-1, 1)), .5f, .06f, 0xa8e0ff, 200);
      if (R[0].id != e.owner || e.t > 1) { F gap = t->diff(e.s, R[0].s); if (gap > 0 && gap < 38 && std::fabs(e.d - R[0].d) < 2.5f) wn = std::max(wn, sat(1 - gap / 38)), wt = I_BOTTLE; }
      if (e.t > 10) { e.type = 0; continue; }
    }
    // 動く
    if (e.v != 0 || e.st == 1) {
      e.p.x += f.x * e.v * h, e.p.z += f.z * e.v * h;
      int i; F s, d;
      t->locate(e.p, e.idx, 7, i, s, d), e.idx = i, e.s = s, e.d = d;
      const Smp& q = t->s[i];
      Ground g = t->ground(e.p + V3(0, .8f, 0), i);
      if (e.type == I_CONE || e.type == I_BUBBLE) {
        if (e.st == 1) {
          e.vy -= 21 * h, e.p.y += e.vy * h;
          if (e.p.y <= g.h && e.vy < 0) {
            e.p.y = g.h;
            if (e.type == I_CONE) e.v = 0, e.st = 2, e.t = 0;
            else if (e.vy < -3) e.vy *= -.35f, e.v *= .5f; else e.vy = 0, e.v = 0, e.st = 3;
          }
        }
      } else {
        e.vy = e.p.y > g.h + .4f ? e.vy - 24 * h : 0;
        e.p.y = e.p.y > g.h + .4f ? std::max(g.h, e.p.y + e.vy * h) : damp(e.p.y, g.h, 26, h);
      }
      if (e.p.y < q.p.y - 7) { e.type = 0; continue; }
      F lim = (d > 0 ? q.hw + q.mr : q.hw + q.ml) - .3f;
      if (std::fabs(d) > lim && !(q.fl & FL_GAP)) { // 壁
        F sd = d > 0 ? 1.f : -1.f, yaw = t->yawAt(s);
        V3 rt = norm(V3(q.r.x, 0, q.r.z));
        e.p -= rt * (sd * (std::fabs(d) - lim)), e.d = sd * lim;
        if (e.type == I_BOTTLE) {
          e.yaw = wrapA(2 * yaw - e.yaw), event(EV_WALL, -1, e.p, 2);
          for (int k = 0; k < 8; k++) part(0, e.p, rt * (-sd * rng.r(1, 4)) + V3(0, rng.r(1, 4), 0), .5f, .06f, 0xa8e0ff, 200);
          if (++e.n > 6) { e.type = 0; continue; }
        } else if (e.type == I_FIRE) {
          if (e.st || e.t > 1) { for (int k = 0; k < 24; k++) part(1, e.p, V3(rng.r(-5, 5), rng.r(1, 7), rng.r(-5, 5)), .6f, .05f, 0xff9040); event(EV_BOOM, -1, e.p, I_FIRE, 0, 1); e.type = 0; continue; }
          e.yaw = yaw;
        } else e.v *= -.3f;
      }
    }
    if (e.type == I_BUBBLE && e.t > 1.9f) { V3 p = e.p; int by = e.owner; e.type = 0; blast(p, 5.0f, by, I_BUBBLE); continue; }
    // 選手に当たる
    for (Racer& o : R) {
      if (o.id == e.owner && e.t < (e.type == I_CONE ? .7f : .45f)) continue;
      V3 v = o.p - e.p;
      if (v.x * v.x + v.z * v.z > 1.0f || v.y > 1.2f || v.y < -1.6f || o.state == RS_FALL) continue;
      if (e.type == I_BUBBLE) { V3 p = e.p; int by = e.owner; e.type = 0; blast(p, 5.0f, by, I_BUBBLE); break; }
      bool guard = o.star > 0 || o.train > 0 || o.inv > 0;
      if (!guard) {
        V3 of = fwdOf(o.dir);
        if (dot(v, of) > .1f && e.type != I_CONE && shield(o)) event(EV_BLOCK, o.id, o.p, e.type);
        else if (o.orbit > 0 && shield(o)) event(EV_BLOCK, o.id, o.p, e.type);
        else hit(o, 0, e.owner, e.type);
      }
      int rgb = e.type == I_CONE ? 0 : e.type == I_FIRE ? 0xffa040 : 0xa8e0ff;
      static const int CF[6] = {0xff4d6a, 0xffd23f, 0x3fd0ff, 0x7dff6a, 0xff8ae0, 0xffffff};
      for (int k = 0; k < 40; k++) part(rgb ? (e.type == I_FIRE ? 1 : 0) : 3, e.p + V3(0, .4f, 0), V3(rng.r(-4, 4), rng.r(2, 8), rng.r(-4, 4)), rgb ? .7f : 1.9f, rgb ? .06f : .07f, rgb ? rgb : CF[k % 6]);
      if (o.inv <= 0 || e.type != I_CONE) e.type = 0;
      break;
    }
    if (!e.type) continue;
    // 物どうし
    if (e.type == I_BOTTLE || e.type == I_FIRE)
      for (Ent& o : E) if (&o != &e && o.type && o.type < 100 && o.type != I_COMET && len2(o.p - e.p) < .9f && (o.owner != e.owner || o.t > .5f)) {
        event(EV_BLOCK, -1, e.p, e.type);
        for (int k = 0; k < 20; k++) part(1, e.p + V3(0, .4f, 0), V3(rng.r(-4, 4), rng.r(2, 6), rng.r(-4, 4)), .5f, .05f, 0xffffff);
        o.type = 0, e.type = 0;
        break;
      }
  }
  // 近づく物の知らせ
  if (wn > 0 && warn <= 0) event(EV_WARN, 0, R[0].p, wt);
  warn = wn, warnType = wt;
  for (Spot& b : t->boxes) b.t = std::max(0.f, b.t - h);
  for (Spot& b : t->coins) b.t = std::max(0.f, b.t - h);
}

void Sim::pickups(Racer& r) {
  for (Pad& q : t->pads) {
    F a = t->diff(q.s, r.s);
    if (std::fabs(a) < q.hl && std::fabs(r.d - q.d) < q.hw + .3f && !r.air && r.state == RS_RUN) {
      if (r.boostKind != 7 || r.boostT < .7f) event(EV_PAD, r.id, r.p);
      boost(r, 1.05f, 1.36f, 7);
    }
  }
  if (r.fin) return;
  for (size_t i = 0; i < t->boxes.size(); i++) {
    Spot& b = t->boxes[i];
    if (b.t > 0) continue;
    F dx = b.p.x - r.p.x, dz = b.p.z - r.p.z, dy = b.p.y - r.p.y - .9f;
    if (dx * dx + dz * dz > 1.7f || std::fabs(dy) > 1.7f) continue;
    b.t = 1.4f;
    event(EV_BOX, r.id, b.p, (int)i);
    for (int k = 0; k < 22; k++) { // 細い光のかけらが、走る人のまわりへはじける(大きな玉にすると、ぼやけて見える)
      V3 w(rng.r(-3, 3), rng.r(-1, 5), rng.r(-3, 3));
      bool g = k % 4 == 0;
      part(g ? 4 : 1, b.p, w * (g ? .8f : 1.3f) + fwdOf(r.dir) * (r.v * .88f), g ? .5f : .42f, g ? .034f : .022f, k & 1 ? 0x8af0ff : 0xff9ae8);
    }
    give(r, roll(r));
  }
  for (size_t i = 0; i < t->coins.size(); i++) {
    Spot& b = t->coins[i];
    if (b.t > 0) continue;
    F dx = b.p.x - r.p.x, dz = b.p.z - r.p.z, dy = b.p.y - r.p.y - .8f;
    if (dx * dx + dz * dz > 1.2f || std::fabs(dy) > 1.4f) continue;
    b.t = 11;
    r.coins = std::min(10, r.coins + 1), r.coinT = 0;
    event(EV_COIN, r.id, b.p, 1, (int)i);
    if (r.boostT <= 0) r.v = std::min(topOf(r) * 1.06f, r.v + 1.3f);
    for (int k = 0; k < 6; k++) part(1, b.p, V3(rng.r(-2, 2), rng.r(1, 4), rng.r(-2, 2)) + fwdOf(r.dir) * (r.v * .6f), .4f, .03f, 0xffd860);
  }
}
