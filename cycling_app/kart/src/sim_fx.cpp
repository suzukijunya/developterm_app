// 粒(しぶき・火花・紙吹雪)とカメラ
#include "sim.h"

Part* Sim::part(int type, V3 p, V3 v, F life, F size, int c, int a) {
  Part& q = P[pn];
  pn = (pn + 1) % MAXP;
  q.p = p, q.v = v, q.life = q.max = life, q.size = size, q.type = type, q.r = c >> 16, q.g = c >> 8, q.b = c, q.a = (uint8_t)a;
  static const F GROW[6] = {1.1f, 0, 2.2f, 0, .4f, .6f}, DRAG[6] = {.9f, .6f, 1.8f, 2.4f, 1.6f, 2.6f}, GR[6] = {11, 12, -.4f, 2.6f, 0, 1.2f};
  q.grow = GROW[type], q.drag = DRAG[type], q.grav = GR[type];
  return &q;
}

void Sim::fx(F h) {
  emitT += h;
  if (emitT > 1 / 60.f) {
    emitT -= 1 / 60.f, emitK++;
    if (emitT > .1f) emitT = 0;
    V3 eye = cam.eye;
    for (Racer& r : R) {
      if (phase < 1 || len2(r.p - eye) > 110 * 110) continue;
      F yaw = r.dir + r.body, v = r.v;
      V3 f = fwdOf(yaw), mv = fwdOf(r.dir) * v, rr = rightOf(yaw), back = r.p - f * .5f;
      bool wet = !t->dry && (!(r.fl & FL_ROOF) || (r.fl & FL_FLOOD));
      if (!r.air && v > 5 && wet) { // タイヤがはね上げる水
        bool flood = r.surf == SF_FLOOD;
        int n = flood ? 5 : 2;
        for (int i = 0; i < n; i++) {
          bool front = i & 1;
          V3 at = front ? r.p + f * .52f : back;
          F sd = rng.r(-1, 1);
          if (flood) part(0, at + rr * (sd * .1f), mv * .35f + rr * (sd * rng.r(1.5f, 4.2f)) + V3(0, rng.r(1.0f, 3.6f), 0), rng.r(.35f, .75f), rng.r(.05f, .13f), 0xcfe0ff, 170);
          else part(0, at + V3(0, .08f, 0), mv * rng.r(.35f, .62f) - f * rng.r(.5f, 2) + rr * (sd * .7f) + V3(0, rng.r(1.6f, 4.2f) * sat(v / 22), 0), rng.r(.25f, .5f), rng.r(.022f, .06f), 0xcfe0ff, 120);
        }
        if (emitK % 3 == r.id % 3) part(2, back + V3(0, .15f, 0), mv * .3f + V3(rng.r(-.4f, .4f), .5f, rng.r(-.4f, .4f)), .7f, .22f, 0xb8c8e0, 26); // 細かい霧
      }
      if (r.dd && !r.air) { // ドリフトの火花(ためた段で色が変わる)
        static const int C[4] = {0xcfe6ff, 0x4fc0ff, 0xffa030, 0xff4fd0};
        int c = C[r.tier], n = r.tier ? 3 + r.tier : 1;
        for (int i = 0; i < n; i++) part(1, back + rr * rng.r(-.08f, .08f) + V3(0, .04f, 0), mv * .45f + rr * (-r.dd * rng.r(.5f, 4.5f)) + V3(0, rng.r(.8f, 4.2f), 0) - f * rng.r(1, 4), rng.r(.18f, .42f), r.tier ? .034f : .022f, c);
        if (t->dry) part(2, back + V3(0, .08f, 0), mv * .22f + rr * (-r.dd * rng.r(.4f, 2)) + V3(0, rng.r(.2f, .9f), 0), rng.r(.4f, .8f), .13f, 0xb4b0aa, 44); // タイヤのけむり
        if (r.tier && (emitK & 1)) part(4, back + V3(0, .1f, 0), mv * .7f, .22f, .16f + .05f * r.tier, c, 120);
      }
      if (r.boostT > 0) { // ダッシュ: 後ろに光の尾
        int c = r.boostKind == 1 ? (r.boostK > 1.33f ? 0xff6ad8 : r.boostK > 1.27f ? 0xffa848 : 0x58c8ff) : 0xff9038;
        for (int i = 0; i < 2; i++) part(1, back + V3(rng.r(-.14f, .14f), rng.r(.02f, .8f), rng.r(-.14f, .14f)), mv * rng.r(.35f, .75f) + V3(rng.r(-1.6f, 1.6f), rng.r(-.2f, 1.6f), rng.r(-1.6f, 1.6f)), rng.r(.14f, .42f), rng.r(.014f, .034f), c);
        part(4, back + V3(0, .33f, 0), mv * .72f, .16f, .20f, c, 90);
      }
      if (r.star > 0) {
        static const int C[6] = {0xff5a5a, 0xffc04a, 0xe8ff5a, 0x5affa0, 0x5ac8ff, 0xc87aff};
        for (int i = 0; i < 2; i++) part(4, r.p + V3(rng.r(-.4f, .4f), rng.r(.1f, 1.6f), rng.r(-.4f, .4f)), mv * .45f + V3(0, rng.r(0, 1), 0), .6f, .07f, C[rng.i(6)]);
      }
      if (r.train > 0) for (int i = 0; i < 4; i++) part(1, r.p + rr * rng.r(-1.1f, 1.1f) + V3(0, rng.r(.1f, 1.9f), 0) + f * rng.r(0, 3), mv * .1f, .5f, .04f, i & 1 ? 0x6affe8 : 0xffffff);
      if (r.wind > 0) part(2, r.p + f * 2.2f + V3(rng.r(-.8f, .8f), rng.r(.3f, 1.6f), rng.r(-.8f, .8f)), f * -9, .35f, .08f, 0xd8e8ff, 90);
      if (r.fly && r.air && wet && r.airT < 1.1f) { // 回る車輪から、道の水が飛びちる
        M4 W = frameOf(r, 0, r.lean) * trickM(r);
        F w = std::max(std::fabs(r.wF), std::fabs(r.wS)), k = 1 - r.airT / 1.1f;
        for (int i = 0; i < 2; i++) { V3 at = W.pt(V3(0, .335f, i ? .5f : -.5f)), out = norm(at - W.pt(V3(0, .78f, 0))); part(0, at + out * .3f, mv * .9f + V3(0, r.vy * .8f, 0) + out * (w * .5f) + V3(rng.r(-.9f, .9f), rng.r(-.9f, .9f), rng.r(-.9f, .9f)), rng.r(.3f, .6f), rng.r(.02f, .05f), 0xcfe0ff, (int)(150 * k)); }
      }
      if (r.state == RS_FLIP && r.stT < .5f) part(2, r.p + V3(0, .6f, 0), V3(rng.r(-1, 1), 1, rng.r(-1, 1)), 1.0f, .3f, 0x9098a8, 60);
      if (r.fin && r.id == 0 && phT < 5) for (int i = 0; i < 3; i++) { static const int C[6] = {0xff4d6a, 0xffd23f, 0x3fd0ff, 0x7dff6a, 0xff8ae0, 0xffffff}; part(3, r.p + f * rng.r(3, 9) + rr * rng.r(-4, 4) + V3(0, rng.r(3.5f, 6), 0), mv * .8f + V3(rng.r(-1, 1), rng.r(-1, .5f), rng.r(-1, 1)), 2.6f, .06f, C[rng.i(6)]); }
    }
  }
  for (Part& q : P) {
    if (q.life <= 0) continue;
    q.life -= h;
    F k = std::exp(-q.drag * h);
    q.v.x *= k, q.v.z *= k, q.v.y = q.v.y * (q.type == 3 ? k : 1) - q.grav * h;
    q.p += q.v * h, q.size += q.grow * q.size * h;
  }
}

static V3 bez(V3 a, V3 b, V3 c, F t) { return mix(mix(a, b, t), mix(b, c, t), t); }

// 目を、壁の外・地面の下へ出さない
void Sim::inside(V3& eye, int idx) const {
  int i; F s, d;
  t->locate(eye, idx, 12, i, s, d);
  const Smp& w = t->s[i];
  if (w.fl & FL_GAP) return;
  F lm = (d > 0 ? w.hw + w.mr : w.hw + w.ml) - .28f;
  if (std::fabs(d) > lm) { F rl = std::sqrt(w.r.x * w.r.x + w.r.z * w.r.z); eye -= V3(w.r.x / rl, 0, w.r.z / rl) * ((std::fabs(d) - lm) * (d > 0 ? 1.f : -1.f)); }
  F gy = w.p.y + d * w.r.y + .55f;
  if (eye.y < gy) eye.y = gy;
  if (w.fl & FL_TUNNEL) eye.y = std::min(eye.y, w.p.y + 3.7f);
}

void Sim::camera(F h) {
  Racer& r = R[0];
  Cam& c = cam;
  V3 eye, at;
  F fov = 58;
  V3 e0 = c.eye;
  if (phase == 0 && !t->loop) openIntro(phT, eye, at, fov), c.init = false;
  else if (phase == 0) { // コースの紹介: 3つの場面 → 選手の列のまわり
    F T = phT;
    auto P = [&](F u, F d, F y) { return t->pos(t->u2s(u), d, y); };
    if (T < 2.6f) { F k = T / 2.6f; eye = bez(P(3.9f, 5, 15), P(3.3f, 3, 8), P(2.75f, 1.5f, 3.2f), k), at = bez(P(2.4f, 0, 10), P(2.2f, 0, 5), P(1.9f, 0, 2.4f), k), fov = 52; }
    else if (T < 4.7f) { F k = (T - 2.6f) / 2.1f; eye = mix(P(9.4f, -2.2f, 1.2f), P(10.5f, 1.4f, 2.4f), k), at = mix(P(10.4f, 1, 3.0f), P(11.6f, 0, 2.6f), k), fov = 50; }
    else if (T < 6.7f) { F k = (T - 4.7f) / 2.0f; eye = mix(P(26.4f, 3.5f, .7f), P(27.2f, -1, 1.8f), k), at = mix(P(27.4f, 0, 2.2f), P(28.4f, 0, 1.4f), k), fov = 52; }
    else { F k = smooth(6.7f, 9.0f, T); F s = t->startS; eye = mix(t->pos(s + 7, -4.6f, .9f), t->pos(s + 1.5f, 4.2f, 1.9f), k), at = mix(t->pos(s - 4, 0, 1.1f), t->pos(s - 6, 0, 1.0f), k), fov = 46; }
    c.init = false;
  } else {
    bool look = (in.btn & B_LOOK) && phase == 2;
    c.back = look ? 1.f : 0.f;
    F spd = sat(r.v / (topBase * 1.35f)), bo = r.boostT > 0 || r.train > 0 ? 1.f : 0.f;
    if (phase >= 3) { // ゴールのあと: まわりを回る
      F a = r.dir + PI + phT * .42f + 1.9f, D = 4.6f;
      c.yaw = dampA(c.yaw, a, 2.2f, h), c.dist = damp(c.dist, D, 2, h);
      at = r.p + V3(0, 1.05f, 0);
      V3 q = fwdOf(c.yaw);
      eye = at - q * c.dist + V3(0, .55f + .35f * std::sin(phT * .3f), 0), fov = 46;
      c.fov = damp(c.fov, fov, 2, h);
      inside(eye, r.idx);
      // 結果の表が右に出るので、選手を画面の左へ寄せる(横長の画面だけ)
      if (aspect > 1.2f) at += norm(cross(at - eye, V3(0, 1, 0))) * (len(at - eye) * std::tan(fov * PI / 360) * aspect * .44f * smooth(2.3f, 3.7f, race - r.finT));
    } else {
      F want = r.dir - r.dd * .10f - r.st * .035f;
      if (!c.init) c.yaw = want, c.y = r.p.y, c.fov = 56, c.dist = 4.9f, c.pitch = 0;
      // 飛んでいる間: 車体の向きが見えるように、少しはなれて、ななめ後ろから見る。着地したら、まうしろへもどる
      bool sky = r.fly && r.air && r.state == RS_RUN;
      if (sky && c.sky < .02f) c.side = r.d > 0 ? 1 : -1; // 道のまん中の側から
      bool down = r.state == RS_CRASH;
      c.sky = damp(c.sky, down ? .7f : sky ? 1.f : 0.f, down ? 3.f : 4.5f, h);
      c.fall = damp(c.fall, down && r.upK < .5f ? 1.f : 0.f, down ? 5.f : 3.f, h);
      c.off = damp(c.off, down ? (fwdOf(r.dir) * r.bz + rightOf(r.dir) * r.bx) * .62f : V3(), 7, h);
      c.yaw = dampA(c.yaw, want, r.state == RS_RUN ? (r.dd ? 6.0f : 7.5f) : 1.2f, h);
      c.y = damp(c.y, r.p.y + (r.fly && r.air ? std::max(-1.7f, std::min(r.vy, 0.f) * .1f) : 0.f), r.fly ? 9.f : r.air ? 5.5f : 13.f, h); // 落ちるときは、おくれずに追う
      c.dist = damp(c.dist, 3.9f + .75f * spd + .5f * bo, 3.5f, h);
      c.fov = damp(c.fov, 54 + 9 * spd + 9 * bo - (sky ? 7.f : 0.f), bo > 0 ? 7.f : sky ? 4.f : 2.6f, h);
      // 坂では、道の傾きに合わせて見下ろす・見上げる
      const Smp& q = t->at(r.s + 3);
      F pt = r.air ? 0 : clampf(q.t.y, -.35f, .35f);
      c.pitch = damp(c.pitch, pt, 4, h);
      F yaw = (look ? c.yaw + PI : c.yaw) - c.side * .52f * c.sky;
      V3 f = fwdOf(yaw);
      F ph = look ? -c.pitch : c.pitch;
      V3 base(r.p.x, c.y, r.p.z);
      base += c.off;
      F D = mix(c.dist + 1.1f * c.sky, 3.9f, c.fall), A = mix(mix(5.2f, 1.6f, c.sky), .5f, c.fall);
      eye = base - f * D + V3(0, mix(1.72f + .25f * c.sky, 1.55f, c.fall) - ph * D * .85f, 0);
      at = base + f * A + V3(0, mix(.98f, .5f, c.fall) + ph * A, 0);
      fov = c.fov;
      inside(eye, r.idx);
    }
    c.init = true;
  }
  c.shake = std::max(0.f, c.shake - h * 2.4f);
  if (c.shake > 0) { F k = c.shake * c.shake * .16f, q = time * 31; eye += V3(noise2(q, 1), noise2(q, 7), noise2(q, 13)) * k; at += V3(noise2(q, 21), noise2(q, 27), noise2(q, 33)) * k; }
  V3 f = norm(at - eye), rt = norm(cross(f, V3(0, 1, 0)));
  F roll = phase >= 1 && phase < 3 ? -r.lean * .045f : 0; // 傾きに合わせて、ほんの少しだけ画面も傾く
  V3 u = cross(rt, f);
  V3 r2 = rt * std::cos(roll) + u * std::sin(roll);
  c.vel = h > 0 && len2(eye - e0) < 60 ? (eye - e0) * (1 / h) : V3();
  c.eye = eye, c.f = f, c.r = r2, c.u = cross(r2, f), c.fov = fov;
}
