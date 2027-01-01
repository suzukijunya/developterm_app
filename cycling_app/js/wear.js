// 選手の服(ジャージ・ビブショーツ・アームカバー・手袋・靴下・くつ)。
// 形は kart/tools/wear.cpp が、体の上に布をかぶせる計算で作る(assets/rider/wear.bin)。生地・縫い目・柄は、ここの GLSL で描く。
// 街・マグマ・ガレージ(three.js)と、雨あかり市(js/kart/actors.js)の両方で使う
window.Wear = (() => {
  "use strict";
  // ---------- 形 ----------
  // wear.bin → { nv, q: 型紙の上の場所, a・b: 右ひざ/左ひざが上のときの形, j・w: 骨, x: [部品, ふちからの距離, かげ, 伸び], ix, cov: 体の点が服のふちからどれだけ中か(cm), bao: 体のかげ }
  function parse(buf) {
    const h = new Uint32Array(buf, 0, 6), [, nv, ni, nt, nb, K] = h;
    if (h[0] !== 0x31524557) throw new Error("wear");
    let o = 24;
    const take = (n) => { const r = new Uint8Array(buf, o, n); o += (n + 3) & ~3; return r; };
    const pos = (acc) => { const s = take(nv * 6), v = new Int16Array(nv * 3); for (let c = 0; c < 3; c++) { let p = 0; for (let i = 0; i < nv; i++) { const z = s[c * 2 * nv + i] | (s[(c * 2 + 1) * nv + i] << 8), d = (z >>> 1) ^ -(z & 1); v[i * 3 + c] = p = acc ? p + d : d; } } return v; };
    const q = pos(true), a = pos(true), b = pos(false);
    for (let i = 0; i < b.length; i++) b[i] += a[i];
    const il = (n) => { const s = take(nv * n), v = new Uint8Array(nv * n); for (let c = 0; c < n; c++) for (let i = 0; i < nv; i++) v[i * n + c] = s[c * nv + i]; return v; };
    const j = il(4), w = il(4), x = il(4), lo = take(ni), hi = take(ni), ix = new Uint16Array(ni);
    for (let i = 0, top = 0; i < ni; i++) { const t = (ix[i] = top - (lo[i] | (hi[i] << 8))); if (t === top) top++; }
    const cov = Float32Array.from(new Int8Array(take(nb)), (v) => v / 20);
    return { nv, ni, nt, nb, K, q, a, b, j, w, x, ix, cov, bao: take(nb).slice() };
  }
  // 点の向き
  function normals(p, ix, nv) {
    const n = new Float32Array(nv * 3);
    for (let i = 0; i < ix.length; i += 3) {
      const a = ix[i] * 3, b = ix[i + 1] * 3, c = ix[i + 2] * 3, ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      (n[a] += x), (n[a + 1] += y), (n[a + 2] += z), (n[b] += x), (n[b + 1] += y), (n[b + 2] += z), (n[c] += x), (n[c + 1] += y), (n[c + 2] += z);
    }
    for (let i = 0; i < nv * 3; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; (n[i] /= l), (n[i + 1] /= l), (n[i + 2] /= l); }
    return n;
  }
  // このファイルの版(?v=…)を、形のファイルにも付ける
  const VER = ((document.currentScript && document.currentScript.src) || "").replace(/^[^?]*/, "");
  let P = null;
  const load = (ver = VER, base = "") => (P ||= (async () => {
    if (api.off) return null; // スマホのレース: 前からの、服を描いた体のまま
    const r = await fetch(base + "assets/rider/wear.bin" + ver);
    if (!r.ok) throw new Error("wear " + r.status);
    const d = parse(await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
    d.n0 = normals(d.a, d.ix, d.nv), d.n1 = normals(d.b, d.ix, d.nv);
    return d;
  })().catch((e) => ((P = null), console.warn("服の形を読めませんでした", e), null)));

  // ---------- 動き: こぐ向きに合わせて、2つの形を混ぜる ----------
  // 骨 7=腰 9=右すね 32=左すね。腰から見た「右ひざと左ひざの差」から、0(右ひざが上)〜1(左ひざが上)を決める
  const BONE = { pelvis: 7, calfR: 9, calfL: 32, knee: [10.9, -1.6, 49.7], d0: -16.28, e: [-0.00211, 0.01739] };
  function kOf(get) { // get(骨の番号) → 4×4 の行列(列ごと)
    const p = get(BONE.pelvis), r = get(BONE.calfR), l = get(BONE.calfL), [x, y, z] = BONE.knee, d = [0, 1, 2].map((c) => -r[c] * x + r[c + 4] * y + r[c + 8] * z + r[c + 12] - (l[c] * x + l[c + 4] * y + l[c + 8] * z + l[c + 12]));
    const s2 = p[0] * p[0] + p[1] * p[1] + p[2] * p[2], e = [1, 2].map((c) => (p[c * 4] * d[0] + p[c * 4 + 1] * d[1] + p[c * 4 + 2] * d[2]) / s2);
    return Math.max(0, Math.min(1, 0.5 - e[0] * BONE.e[0] - e[1] * BONE.e[1]));
  }
  const VS_K = `float wearK(mat4 p, mat4 r, mat4 l) {
  vec3 d = (r * vec4(-10.9, -1.6, 49.7, 1.) - l * vec4(10.9, -1.6, 49.7, 1.)).xyz;
  return clamp(.5 - dot(vec2(dot(p[1].xyz, d), dot(p[2].xyz, d)) / dot(p[0].xyz, p[0].xyz), vec2(-.00211, .01739)), 0., 1.);
}
`;

  // ---------- 見た目(GLSL) ----------
  // q: 型紙の上の場所(cm。ジャージなどは 左+・後ろ+・上+、ポケットは 背中の中心から横・すそから上、手袋は 手の横・指の先・甲、くつは 外側・かかとから・高さ)
  // pt: 部品 0〜2 ジャージ 3 ポケット 4 ショーツ 5 アームカバー 6 手袋 7 靴下 8 くつ 9 くつ底 10 ダイヤル
  // e: ふちからの距離(cm) st: 布の伸び(1 = 型紙のまま)
  const RAIN = `
float wwPx; // 1画素の大きさ(cm)
float wwH(vec2 p) { vec3 a = fract(p.xyx * .1031); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }
float wwN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(wwH(i), wwH(i + vec2(1, 0)), f.x), mix(wwH(i + vec2(0, 1)), wwH(i + vec2(1, 1)), f.x), f.y); }
// 雨の夜: 布のぬれ方のむら(0 = かわきぎみ 1 = ぐっしょり)
float wwPatch(vec3 q) { return smoothstep(.36, .64, wwN(q.xz * .30 + q.y * .23) * .6 + wwN(q.xz * 1.1 - q.yx * .8) * .4); }
// 雨の夜: 布の上にのった、小さな水の玉(上を向いた所ほど多い)
void wwDrop(inout float h, inout float r, vec3 q, float up) {
  vec2 u = vec2(q.x + q.y * .6, q.z + q.y * .35) / .58, c = floor(u); float a = wwH(c + 3.7), b = wwH(c + 91.3), s = mix(.06, .17, b * b), d = length((fract(u) - .5) * .58 - (vec2(wwH(c + 17.1), wwH(c + 57.9)) - .5) * .22);
  float on = step(a, .62 * smoothstep(-.1, .6, up)) * clamp((s - d) / wwPx + .5, 0., 1.) * min(1., s / wwPx);
  h += on * sqrt(max(0., s * s - d * d)) * .6; r = mix(r, .1, on);
}
// でこぼこの高さ(m)から、面の向きを少し曲げる(P: 目から見た場所 N: 面の向き)
vec3 wwBump(vec3 P, vec3 N, float h) {
  vec3 dx = dFdx(P), dy = dFdy(P), r1 = cross(dy, N), r2 = cross(N, dx); float det = dot(dx, r1);
  return normalize(abs(det) * N - sign(det) * (dFdx(h) * r1 + dFdy(h) * r2));
}
`;
  const GLSL = RAIN + `
struct Wr { vec3 c; float r, m, s, h; }; // 色・ざらつき・金属・毛羽の光・でこぼこの高さ(cm)
float wwS(float d) { return clamp(d / wwPx + .5, 0., 1.); } // さかい(0 → 1)
float wwL(float d, float w) { float a = max(w, wwPx * .55); return clamp((a - abs(d)) / wwPx + .5, 0., 1.) * min(1., w / a); } // 幅 2w の線
float wwG(float d, float w) { return exp(-d * d / (w * w)); }
float wwF(float pitch) { return smoothstep(pitch * .5, pitch * .2, wwPx); } // 細かい模様は、画素より細かくなる前に消す
// 平らな縫い目(d: 縫い目からの距離 t: 縫い目にそった長さ): 少し盛り上がり、両側に糸の目がならぶ
void wwSeam(inout Wr o, float d, float t, vec3 th, float k) {
  o.h += .05 * wwG(d, .24) * k;
  o.c *= 1. - .30 * k * wwL(abs(d) - .30, .07);
  float n = mix(.45, smoothstep(.15, .45, abs(fract(t * 3.1) - .5)), wwF(.3));
  o.c = mix(o.c, th, .55 * k * n * wwL(abs(d) - .15, .055));
}
// 細かいしわ: 布が縮んでいる所(st < 1)に、縮む向きと直角の、細い筋
float wwCr(vec2 p, float st) { float a = clamp(.985 - st, 0., .16) * 6.; return a * (wwN(vec2(p.x * .95 + wwN(p * .22) * 1.6, p.y * .16)) - .5) * .30; }
const vec2 WW_AD = vec2(.70338, -.71082); // 腕の向き(横・上)
float wwCollar(vec3 q) { float a = atan(abs(q.x), 2. - q.y) * 57.2958; return 151.5 + 5.7 * smoothstep(6., 60., a) - 1.1 * smoothstep(95., 180., a); }
float wwHem(vec3 q) { return mix(96.5, 91., smoothstep(-9., 8., q.y)); }
// ジャージの切りかえ: x 腕にそった長さ y 腕の軸からの距離 z 袖の側(+)/胴の側(-)のラグランの線 w 胴まわりの長さ(0 = 背中の中心)
vec4 wwCut(vec3 q) {
  float ax = abs(q.x); vec2 a = vec2(ax, q.z) - vec2(21., 142.8);
  return vec4(dot(a, WW_AD), abs(dot(a, vec2(-WW_AD.y, WW_AD.x))), (ax - 7.2 - (151.5 - q.z) * .47) * .905, atan(ax, q.y + 3.5) * 15.5);
}
// 服の部品ごとの色と作り。c0: その場所の、柄の色 th: 糸の色 C: [1]差し色 [2]ショーツ [3]アームカバー [4]手袋 [5]靴下 [6]くつ
Wr wear(vec3 q, int pt, float e, float st, vec3 c0, vec3 th, vec3 C[7]) {
  Wr o; o.c = c0; o.r = .66; o.m = 0.; o.s = 1.; o.h = 0.; float ax = abs(q.x);
  if (pt <= 2) {
    vec4 k = wwCut(q); float arm = step(128.5, q.z + max(0., ax - 19.) * 40.), body = 1. - smoothstep(0., 1.5, k.z) * arm, cz = wwCollar(q) - q.z, ht = q.z - wwHem(q);
    bool sl = ax > 19.5 && k.y < 13. && k.x > 1.; float side = wwS(k.w - 20.4) * wwS(31. - k.w) * wwS(130.5 - q.z) * (sl ? 0. : 1.);
    float lyc = sl ? 1. : wwS(k.z) * arm, sb = smoothstep(18.5, 21.5, ax) * smoothstep(-2., 3., k.x); // lyc: なめらかな生地(袖と肩)
    o.h += mix(wwCr(vec2(q.z, q.x), st), wwCr(vec2(k.x, k.y), st), sb);
    // 生地: 細かいメッシュ(胴)・粗いメッシュ(わき)・なめらかなライクラ(袖)
    vec2 m = vec2(k.w, q.z); float pit = mix(.24, .42, side), f = wwF(pit) * (1. - lyc) * smoothstep(2.6, 2.8, cz); vec2 g = vec2(m.x, m.y + .5 * pit * mod(floor(m.x / pit), 2.)) / pit; float hole = smoothstep(.30, .18, length(fract(g) - .5));
    o.c *= 1. - f * hole * mix(.22, .5, side); o.h -= f * wwF(pit * .45) * hole * .012; o.c *= 1. - side * .16; o.r = mix(o.r, .78, side); o.r = mix(o.r, .54, lyc);
    // 縫い目: ラグラン・わき(2本)・えり・すそ・袖口
    if (!sl || k.x < 8.) wwSeam(o, k.z, q.z, th, smoothstep(130., 132.5, q.z) * smoothstep(1.8, 2.6, cz));
    if (!sl) { float lo = smoothstep(131., 128.5, q.z) * smoothstep(2., 2.6, ht); wwSeam(o, k.w - 20.4, q.z, th, lo); wwSeam(o, k.w - 31., q.z, th, lo); }
    if (ax < 13. && q.z > 145.) { wwSeam(o, cz - 2.7, atan(q.x, q.y) * 7., th, 1.); o.h += .05 * smoothstep(2.9, 2.3, cz); }
    if (!sl && ht < 4.) { float b = smoothstep(2.5, 2.2, ht), rb = sin(k.w * 9.) * wwF(.7); wwSeam(o, ht - 2.35, k.w, th, 1.); o.h += b * (.07 + .005 * rb * wwF(.4)); o.c *= 1. - b * .05 * (1. - rb); }
    if (sl && e < 4.5) { float b = smoothstep(3.3, 3.1, e), rb = sin(e * 15.) * wwF(.42); o.h += .03 * b + .008 * b * rb * wwF(.25); o.c *= 1. - b * (.10 - .08 * rb); o.c *= 1. - .35 * wwL(e - 3.25, .05); }
    // 前のファスナー
    if (q.y < 0. && ax < 2.5) { float z = smoothstep(wwHem(q) + .5, wwHem(q) + 1.2, q.z); wwSeam(o, ax - 1.25, q.z, th, z); o.h += .10 * z * (wwG(ax - .55, .22)); float tt = mix(.5, smoothstep(.2, .3, abs(fract(q.z * 3.3) - .5)), wwF(.3)); o.c = mix(o.c, vec3(.012), z * wwL(ax, .34)); o.c = mix(o.c, vec3(.09), z * wwL(ax, .20) * tt); o.r = mix(o.r, .35, z * wwL(ax, .25)); }
  } else if (pt == 3) { // 背中の3つのポケット
    float au = abs(q.x), f = wwF(.24); vec2 g = vec2(q.x, q.y + .12 * mod(floor(q.x / .24), 2.)) / .24; o.c *= 1. - f * .2 * smoothstep(.30, .18, length(fract(g) - .5));
    o.h += wwCr(vec2(q.y, q.x), st);
    float in_ = smoothstep(0., .6, e); wwSeam(o, au - 6.6, q.y, th, 1.); o.h -= .10 * wwG(au - 6.6, .16); o.c *= 1. - .28 * wwG(au - 6.6, .32);
    wwSeam(o, au - 19.2, q.y, th, 1.); o.c *= 1. - .4 * wwL(q.y - 2.25, .12);
    float b = smoothstep(1.55, 1.35, e), rb = sin(q.x * 7.5) * wwF(.84); wwSeam(o, e - 1.5, q.x, th, in_); o.h += b * (.05 + .006 * rb * wwF(.4)); o.c *= 1. - b * .06 * (1. - rb); // 口のゴム
    o.c = mix(o.c, th * 1.3, .8 * wwL(au - 6.6, .30) * wwL(e - 1.0, .45)); // 止め縫い
  } else if (pt == 4) { // ビブショーツ
    o.c = C[2]; o.r = .50; o.s = .9; float hem = q.z < 75. ? e : 9., bk = smoothstep(-1., 1.5, q.y), lx = ax - 9.3, ly = q.y - .3, th_ = atan(ly, lx), rr = length(vec2(lx, ly));
    o.h += wwCr(vec2(q.z, q.x), st); o.c *= 1. + clamp(st - 1.02, 0., .25) * 2.2; o.c += clamp(st - 1.05, 0., .2) * .05; // 伸びた所は、糸のすき間で少し白っぽい
    float up = smoothstep(73., 76., q.z), pan = ax - (2.6 + max(0., q.z - 80.) * .34); wwSeam(o, pan * .94, q.z, th, bk * smoothstep(79.5, 81., q.z)); // おしりの当て布
    wwSeam(o, (th_ - 1.05) * rr, q.z, th, smoothstep(5.2, 5.8, hem) * smoothstep(97., 93., q.z) * smoothstep(3., 5., rr)); // ももの外の後ろ
    wwSeam(o, (th_ + .75) * rr, q.z, th, smoothstep(5.2, 5.8, hem) * smoothstep(97., 93., q.z) * smoothstep(3., 5., rr)); // ももの外の前
    wwSeam(o, (abs(th_) - 3.05) * rr, q.z, th, smoothstep(5.2, 5.8, hem) * smoothstep(78., 75., q.z)); // 内もも
    float b = smoothstep(5.6, 5.3, hem), rb = sin(q.z * 21.) * wwF(.3), hx = wwF(.5) * (sin(th_ * rr * 6.3 + q.z * 6.3) * sin(th_ * rr * 6.3 - q.z * 6.3)); // すその滑り止めの帯
    o.c = mix(o.c, o.c * 1.28 + .004, b); o.h += b * (.035 + .006 * hx); o.c *= 1. + b * .12 * hx; o.c *= 1. - .4 * wwL(hem - 5.5, .06); o.r = mix(o.r, .6, b); o.c = mix(o.c, C[1], wwL(hem - 4.55, .16) * .85);
    float kn = sin(th_ * rr * 26.) * wwF(.24); o.c *= 1. + .07 * kn; o.h += .002 * kn * wwF(.12);
  } else if (pt == 5) { // アームカバー
    o.c = C[3]; o.r = .70; vec2 a = vec2(ax, q.z) - vec2(21., 142.8); float ta = dot(a, WW_AD), td = dot(a, vec2(-WW_AD.y, WW_AD.x)), an = atan(q.y - .5 + .12 * max(0., ta - 29.), td) * 4.4;
    o.h += wwCr(vec2(ta, td), st) * 1.15; float kn = sin(an * 24.) * wwF(.26); o.c *= 1. + .07 * kn; o.h += .003 * kn * wwF(.13); wwSeam(o, an + 9., ta, th * .8, 1.);
    float b = smoothstep(1.3, 1.1, e); o.h += .03 * b; o.c *= 1. - .35 * wwL(e - 1.25, .05); o.c = mix(o.c, C[1] * .6 + .25, wwL(an - 6., .22) * wwL(ta - 40., 3.2) * .9); // 光る線
  } else if (pt == 6) { // 指切りの手袋
    o.c = C[4]; o.r = .62; float bk = wwS(q.z - .2), f = wwF(.3); vec2 g = vec2(q.x, q.y + .15 * mod(floor(q.x / .3), 2.)) / .3; float ho = smoothstep(.32, .2, length(fract(g) - .5));
    vec3 pl = mix(C[4], vec3(.10, .102, .108), .7) * (1. - .12 * f * step(.5, fract(q.x * 2.2 + q.y * 2.2)));
    o.c = mix(pl, o.c * (1. - .35 * f * ho), bk); o.r = mix(.82, .6, bk); wwSeam(o, q.z - .2, q.y, th, .8);
    o.h += bk * (.05 * wwG(q.y - 7.2, .9) * smoothstep(.2, .8, abs(fract(q.x * .48) - .5) * 2.)); // 指のつけ根の当て
    float b = smoothstep(1.3, 1.1, e) * step(q.y, 1.5); o.h += .04 * b; o.c *= 1. - .3 * wwL(e - 1.2, .05) * step(q.y, 1.5); o.c *= 1. - .35 * wwL(e - .35, .05);
    o.c = mix(o.c, C[1], bk * wwL(q.y - 3.6 - abs(q.x) * .35, .22) * .9);
  } else if (pt == 7) { // 靴下
    o.c = C[5]; o.r = .84; o.s = 1.2; float an = atan(q.y - .2, ax - 11.2) * 4.6, top = q.z > 16. ? e : 9., rb = sin(an * 7.4), fr = wwF(.85); o.h += .022 * rb * fr + wwCr(vec2(q.z, an), st); o.c *= 1. - .10 * fr * (.5 - .5 * rb);
    float fk = wwF(.2) * sin(q.z * 31.); o.c *= 1. + .05 * fk; o.h += .035 * smoothstep(2.6, 2.3, top); o.c *= 1. - .3 * wwL(top - 2.5, .06); o.c = mix(o.c, C[1], max(wwL(top - 3.5, .22), wwL(top - 4.4, .22)) * .9);
  } else if (pt == 8) { // くつ: なめらかな人工の革
    o.c = C[6]; o.r = .34; o.s = .15; float s = q.y, x = q.x, h = q.z, n = wwN(q.xy * 9.) - .5; o.h += .004 * n * wwF(.2);
    float w = x + 1.1 - .16 * (s - 4.), on = smoothstep(3., 4., s) * smoothstep(15.5, 14., s); o.h += .09 * on * smoothstep(-.12, .12, w); o.c *= 1. - .55 * on * wwL(w, .09); // 甲の重ね
    float tv = smoothstep(13.2, 13.8, s) * smoothstep(19.2, 18.4, s) * step(abs(x - .2), 3.1 - .25 * max(0., s - 15.)) * smoothstep(1.8, 2.4, h); vec2 g = vec2(x + .32 * mod(floor(s / .56), 2.), s) / vec2(.64, .56); float d = length((fract(g) - .5) * vec2(.64, .56)); o.c *= 1. - .85 * tv * clamp((.15 - d) / wwPx + .5, 0., 1.) * min(1., .2 / wwPx); // つま先の穴
    float hl = smoothstep(-3.6, -4., s); o.r = mix(o.r, .2, hl); o.c = mix(o.c, vec3(.42), hl * wwL(x - .5, .42) * step(3., h) * step(h, 9.)); o.r = mix(o.r, .4, hl * wwL(x - .5, .42)); // かかとの光る帯
    o.c *= 1. - .45 * smoothstep(1.9, 1.3, h - .35 * smoothstep(13., 22., s) * 3.); float b = smoothstep(.9, .6, e); o.r = mix(o.r, .85, b); o.h += .06 * b; o.c = mix(o.c, o.c * .7 + .006, b); // 底のきわ・はき口
  } else if (pt == 9) { // くつ底: カーボンの綾織りと、クリート
    bool cl = q.z < -.72 && q.y > 9. && q.y < 15.4 && ax < 3.; vec2 g = floor(vec2(q.x + q.z, q.y) / .2); float tw = mod(g.x + g.y, 4.) < 2. ? 1. : 0.; o.c = cl ? vec3(.05, .051, .055) : mix(vec3(.014), mix(vec3(.007), vec3(.030), tw), wwF(.5)); o.r = cl ? .55 : .24; o.s = 0.; o.m = 0.;
  } else { o.c = mix(vec3(.02), vec3(.34, .35, .37), smoothstep(.86, .92, e) * smoothstep(1.02, .98, e)); o.r = .32; o.m = .6; o.s = 0.; if (e > 1.) o.c = vec3(.03) * (1. + .8 * sin(atan(q.x, q.y) * 20.) * 0.); }
  o.h = clamp(o.h, -.4, .4);
  return o;
}
`;
  // ジャージの柄(three.js 用)。D: 柄の番号。a: 主の色 b: 差し色
  const KIT = `
vec3 wwKit(vec3 q, int pt, float D, vec3 a, vec3 b) {
  if (pt == 3) { float t = q.x / 15.5; q = vec3(sin(t) * 14., cos(t) * 11. - 3.5, q.y + 92.); }
  vec4 k = wwCut(q); float ax = abs(q.x), sl = smoothstep(-wwPx, wwPx, k.z) * step(128.5, q.z + max(0., ax - 19.) * 40.); bool arm = ax > 19.5 && k.y < 13. && k.x > 1.; if (arm) sl = 1.;
  float cz = wwCollar(q) - q.z, z = q.z, cu = arm ? 22. - k.x : 99.; vec3 dk = a * .30, c = a;
  if (D < .5) { // 無地: 肩と袖が少し明るく、細い線だけ
    c = mix(a, a * 1.22 + .002, sl); if (!arm) c = mix(c, a * .62, wwS(k.w - 20.4) * wwS(31. - k.w) * wwS(130.5 - z)); c = mix(c, b * .7, wwL(k.z - .55, .11) * smoothstep(130.5, 132.5, z) * step(2.7, cz) * (arm && k.x > 8. ? 0. : 1.)); c = mix(c, b, wwL(cu - 3.9, .16) * .9); c = mix(c, b, arm || pt == 3 ? 0. : wwL(z - wwHem(q) - 1.1, .30) * wwL(k.w, 3.6) * .9); return c; }
  if (D < 1.5) { float t = arm ? 9.5 - k.x : z - 129.; c = mix(a, b, wwL(t, 4.2)); c = mix(c, b, wwL(abs(t) - 5.7, .4)); } // 胸の太い帯
  else if (D < 2.5) { float s = (z - 122.) * .78 + q.x * (q.y < 0. ? -.62 : .62); c = mix(a, b, wwS(s)); c = mix(c, dk, wwL(s + 1.3, .5)); c = mix(c, b, wwL(s + 3.4, .35)); c = mix(c, q.x > 0. ? b : a, sl); } // ななめの切りかえ。袖と肩は、左が差し色・右が主の色
  else if (D < 3.5) { float t = clamp((z - 104.) / 34., 0., 1.), r = 2.1, u = arm ? k.y * 2. : k.w, v = mod(z, r) / r; c = mix(a, b, wwS((t - abs(v - .5) * 2.) * r * .5)); } // しまの幅で、上ほど差し色
  else if (D < 4.5) { c = mix(a, b, sl); c = mix(c, dk, wwL(k.z + .9, .35) * step(128.5, z) * (arm ? 0. : 1.)); c = mix(c, b, arm ? 0. : wwS(20.4 - k.w) * 0. + wwL(z - 113., .5) + wwL(z - 110.8, .3)); } // 肩と袖が差し色
  else if (D < 5.5) { float p = arm ? 99. : ax; c = mix(a, b, wwS(5.2 - p)); c = mix(c, dk, wwL(p - 6.2, .35)); if (arm) c = mix(c, b, wwL(k.x - 12., 1.6)); } // 背骨の太い線
  else { float t = arm ? k.x * .9 + 2. : z; float h = abs(fract(t / 5.2) - .5) * 5.2; c = mix(a, b, clamp((h - 1.9) / wwPx + .5, 0., 1.) * (arm ? 1. : smoothstep(99., 101., z))); } // 横じま
  if (!arm) c = mix(c, mix(dk, a, .25), wwS(k.w - 20.4) * wwS(31. - k.w) * wwS(130.5 - z)); // わき
  c = mix(c, dk, wwS(2.7 - cz) * step(ax, 13.) * step(145., z)); c = mix(c, dk, wwS(3.2 - cu)); return c;
}
`;

  // ---------- three.js の部品(街・マグマ・ガレージ) ----------
  const s2l = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)), lin = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255].map((v) => s2l(v / 255));
  const WET = { value: 0 }; // 雨の夜: ぬれて、少し暗く、つやが出る
  // 自分の服(ガレージ・街): 黒いジャージとショーツ、灰色のアームカバー
  const OWN = { kit: 0x24262c, acc: 0x8a929e, shorts: 0x1b1c20, cover: 0x666e7b, glove: 0x1e1f23, sock: 0x212328, shoe: 0x17181b, design: 0 };
  let geo = null, dep = null;
  function geometry(THREE, d) {
    if (geo) return geo;
    const g = (geo = new THREE.BufferGeometry()), K = 1 / d.K, n = d.nv, f = (s) => Float32Array.from(s, (v) => v * K), A = f(d.a), B = new Float32Array(n * 3), X = new Float32Array(n * 4), q8 = (s) => Int8Array.from(s, (v) => Math.round(v * 127));
    for (let i = 0; i < n * 3; i++) B[i] = (d.b[i] - d.a[i]) * K;
    for (let i = 0; i < n; i++) (X[i * 4] = d.x[i * 4]), (X[i * 4 + 1] = d.x[i * 4 + 1] / 20), (X[i * 4 + 2] = d.x[i * 4 + 2] / 255), (X[i * 4 + 3] = d.x[i * 4 + 3] / 200 + 0.5);
    const at = (k, a, s, nm) => g.setAttribute(k, new THREE.BufferAttribute(a, s, nm));
    at("position", A, 3), at("normal", q8(d.n0), 3, true), at("wB", B, 3), at("wM", q8(d.n1), 3, true), at("wQ", f(d.q), 3), at("wX", X, 4), at("skinIndex", d.j, 4), at("skinWeight", d.w, 4, true);
    g.setIndex(new THREE.BufferAttribute(d.ix, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, -10, 85), 150);
    g.boundingBox = new THREE.Box3(new THREE.Vector3(-70, -40, 0), new THREE.Vector3(70, 30, 160));
    return g;
  }
  const VS = (sh, col) => {
    sh.vertexShader = sh.vertexShader.replace("#include <skinning_pars_vertex>", "#include <skinning_pars_vertex>\nattribute vec3 wB, wM, wQ; attribute vec4 wX;\n" + (col ? "varying vec3 vWQ; varying vec3 vWX; flat varying int vWP;\n" : "") + VS_K)
      .replace("#include <beginnormal_vertex>", "float wK = wearK(getBoneMatrix(7.), getBoneMatrix(9.), getBoneMatrix(32.));\nvec3 objectNormal = mix(normal, wM, wK);")
      .replace("#include <begin_vertex>", (col ? "vWQ = wQ; vWX = wX.yzw; vWP = int(wX.x + .5);\n" : "float wK = wearK(getBoneMatrix(7.), getBoneMatrix(9.), getBoneMatrix(32.));\n") + "vec3 transformed = position + wB * wK;");
  };
  // 服の材質。look: { kit, acc, shorts, cover, glove, sock, shoe, design }(色は 0xRRGGBB。なければ、自分の服の色)
  function material(THREE, look) {
    const L = { ...OWN, ...look }, C = [L.kit, L.acc, L.shorts, L.cover, L.glove, L.sock, L.shoe].map((h) => new THREE.Vector3(...lin(h))), U = { uWC: { value: C }, uWD: { value: L.design }, uWW: WET, uWI: { value: 0 } };
    const m = new THREE.MeshPhysicalMaterial({ roughness: 0.62, metalness: 0, sheen: 0.35, sheenColor: new THREE.Color(0x6a7280).convertSRGBToLinear(), sheenRoughness: 0.5, side: THREE.DoubleSide, shadowSide: THREE.BackSide });
    m.name = "wear";
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      VS(sh, true);
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vWQ; varying vec3 vWX; flat varying int vWP; uniform vec3 uWC[7]; uniform float uWD, uWW, uWI;\n" + GLSL + KIT)
        .replace("#include <color_fragment>", "#include <color_fragment>\nif (uWI > .5 && vWP <= 2 && abs(vWQ.x) < 20.) discard;\nwwPx = clamp(max(length(dFdx(vWQ)), length(dFdy(vWQ))) * .75, .004, 3.);\nvec3 wk = vWP <= 3 ? wwKit(vWQ, vWP, uWD, uWC[0], uWC[1]) : vec3(0.);\nWr wr = wear(vWQ, vWP, vWX.x, vWX.z, wk, vWP <= 3 ? mix(wk, vec3(.16), .35) : uWC[1] * .3 + .03, uWC);\nfloat wWet = uWW * (vWP >= 9 ? .3 : 1.), wPt = 0., wSp = 1.; float wIn = gl_FrontFacing ? 1. : .5, wAO = vWX.y * (gl_FrontFacing ? 1. : .4);\nif (vWP <= 7) { wSp = .7; if (wWet > 0.) wPt = wWet * wwPatch(vWQ); }\ndiffuseColor.rgb = wr.c * (1. - (vWP <= 7 ? .16 : .3) * wWet - .22 * wPt) * wIn;")
        .replace("#include <roughnessmap_fragment>", "float roughnessFactor = clamp(wr.r + (vWP <= 7 ? .10 * wWet - .24 * wPt : -.12 * wWet), .12, 1.);")
        .replace("#include <metalnessmap_fragment>", "float metalnessFactor = wr.m;")
        .replace("#include <normal_fragment_maps>", "if (wWet > .5) wwDrop(wr.h, roughnessFactor, vWQ, dot(normal, (viewMatrix * vec4(0., 1., 0., 0.)).xyz));\nnormal = wwBump(- vViewPosition, normal, wr.h * .0098);")
        .replace("#include <lights_physical_fragment>", "#include <lights_physical_fragment>\nmaterial.specularColor *= wSp; material.specularF90 *= wSp;\n#ifdef USE_SHEEN\nmaterial.sheenColor *= wr.s * wAO;\n#endif")
        .replace("#include <aomap_fragment>", "#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= wAO; reflectedLight.indirectSpecular *= wAO; reflectedLight.directDiffuse *= mix(1., wAO, .3); reflectedLight.directSpecular *= mix(1., wAO, .5);");
    };
    m.customProgramCacheKey = () => "wear2";
    m.userData.wear = 1;
    m.wearU = U;
    return m;
  }
  // 影の地図に描くときの材質(同じ形の混ぜ方)
  function depth(THREE) {
    if (dep) return dep;
    dep = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    dep.onBeforeCompile = (sh) => VS(sh, false);
    dep.customProgramCacheKey = () => "wearD1";
    return dep;
  }
  // 一人称の視点: 暗い道でも手が見えるように、手袋を少し明るい灰色にする。頭のすぐ後ろから見るので、えりと背中は描かない(低い姿勢で、目の前をふさぐ)
  const bright = (m, on) => { if (m.wearU.uWI.value !== +on) m.wearU.uWC.value[4].set(...lin(on ? 0x4a4d54 : OWN.glove)), (m.wearU.uWI.value = +on); };
  // ガレージの写真モード用: いまの姿勢の形(骨で動かない、ふつうの形)を、部品ごとに作る。返す物: [{ geometry, material }]
  function still(THREE, o) {
    const g = o.geometry.attributes, n = g.position.count, sk = o.skeleton, M = sk.bones.map((b, i) => new THREE.Matrix4().multiplyMatrices(o.bindMatrixInverse, b.matrixWorld).multiply(sk.boneInverses[i]).multiply(o.bindMatrix).elements), k = kOf((i) => M[i]), pos = new Float32Array(n * 3), A = g.position.array, B = g.wB.array, J = g.skinIndex.array, W = g.skinWeight.array;
    for (let i = 0; i < n; i++) { const q = i * 3, x = A[q] + B[q] * k, y = A[q + 1] + B[q + 1] * k, z = A[q + 2] + B[q + 2] * k; for (let e = 0; e < 4; e++) { const w = W[i * 4 + e] / 255; if (!w) continue; const m = M[J[i * 4 + e]]; for (let c = 0; c < 3; c++) pos[q + c] += w * (m[c] * x + m[c + 4] * y + m[c + 8] * z + m[c + 12]); } }
    const ix = o.geometry.index.array, X = g.wX.array, C = o.material.wearU.uWC.value, nor = normals(pos, ix, n), kind = [0, 0, 0, 0, 2, 3, 4, 5, 6, 6, 6], out = [];
    for (const c of [0, 2, 3, 4, 5, 6]) {
      const r = [];
      for (let i = 0; i < ix.length; i += 3) if (kind[X[ix[i] * 4]] === c) r.push(ix[i], ix[i + 1], ix[i + 2]);
      const e = new THREE.BufferGeometry(), m = new THREE.MeshPhysicalMaterial({ roughness: c === 6 ? 0.34 : 0.66, side: THREE.DoubleSide });
      e.setAttribute("position", new THREE.BufferAttribute(pos, 3)), e.setAttribute("normal", new THREE.BufferAttribute(nor, 3)), e.setIndex(r), m.color.setRGB(C[c].x, C[c].y, C[c].z), (m.name = "wear");
      out.push({ geometry: e, material: m });
    }
    return out;
  }
  // 体(src: 骨つきの体の1つ)と同じ骨で動く服を作る
  function mesh(THREE, d, src, mat) {
    const m = new THREE.SkinnedMesh(geometry(THREE, d), mat);
    m.name = "wear";
    m.userData.wear = true;
    m.position.copy(src.position), m.quaternion.copy(src.quaternion), m.scale.copy(src.scale);
    m.bind(src.skeleton, src.bindMatrix);
    m.frustumCulled = src.frustumCulled;
    m.castShadow = m.receiveShadow = true;
    m.customDepthMaterial = depth(THREE);
    return m;
  }
  // 体の肌を、服に合わせて作り直す。
  // at: { position・normal・uv・joints・weights: { a: 数の並び, n: 1点の数の個数 } } lists: 三角形の番号の並び(いくつでも)。返す物: { at, lists }
  //  1) 服に隠れる所を、ふちの少し内側(2.4cm。動いても、すき間から向こうが見えない所)で切り落とす
  //  2) 面を細かく分けて、丸みをつける(足は2回・顔と指は1回。ひざ・ふくらはぎ・頭の角ばりをなくす)
  //  3) 服のふちの下の肌を、少し押しこむ(肌が服の外へ出ない)
  function skin(d, at, lists, fine = true) {
    const P = at.position, N = at.normal, J = at.joints, W = at.weights, uv = at.uv, full = W.a instanceof Float32Array ? 1 : W.a instanceof Uint8Array ? 255 : 65535;
    const pos = Array.from(P.a), nor = Array.from(N.a), tex = Array.from(uv.a), cov = Array.from(d.cov), jw = []; // jw: 点ごとの { 骨: 重み }
    for (let i = 0; i < d.nb; i++) { const m = new Map(); for (let k = 0; k < 4; k++) { const w = W.a[i * 4 + k] / full; if (w > 0) m.set(J.a[i * 4 + k], (m.get(J.a[i * 4 + k]) || 0) + w); } jw.push(m); }
    const nn = N.a instanceof Float32Array ? 1 : N.a instanceof Int8Array ? 127 : 32767;
    // 2つの点の間に、点を足す。wn: 同じ場所の点で平均した向き(あれば、丸みをつける)
    const add = (a, b, t, wn) => {
      const i = jw.length, m = new Map(), c = [0, 1, 2].map((k) => pos[a * 3 + k] * (1 - t) + pos[b * 3 + k] * t), q = [0, 1, 2].map((k) => nor[a * 3 + k] * (1 - t) + nor[b * 3 + k] * t), l = nn / (Math.hypot(...q) || 1);
      if (wn) { const A = wn(a), B = wn(b), da = [0, 1, 2].reduce((s, k) => s + (pos[b * 3 + k] - pos[a * 3 + k]) * A[k], 0), db = [0, 1, 2].reduce((s, k) => s + (pos[a * 3 + k] - pos[b * 3 + k]) * B[k], 0); for (let k = 0; k < 3; k++) c[k] -= (da * A[k] + db * B[k]) / 8; }
      pos.push(...c), nor.push(q[0] * l, q[1] * l, q[2] * l), tex.push(tex[a * 2] * (1 - t) + tex[b * 2] * t, tex[a * 2 + 1] * (1 - t) + tex[b * 2 + 1] * t), cov.push(cov[a] * (1 - t) + cov[b] * t);
      for (const [k, w] of jw[a]) m.set(k, w * (1 - t));
      for (const [k, w] of jw[b]) m.set(k, (m.get(k) || 0) + w * t);
      jw.push(m);
      return i;
    };
    const once = (f) => { const id = new Map(); return (a, b) => { const k = a < b ? a * 131072 + b : b * 131072 + a; if (!id.has(k)) id.set(k, f(a, b)); return id.get(k); }; };
    const F = (i) => cov[i] - 2.4, cut = once((a, b) => add(a, b, F(a) / (F(a) - F(b))));
    let out = lists.map((ix) => { const r = []; for (let i = 0; i < ix.length; i += 3) { const g = []; for (let k = 0; k < 3; k++) { const a = ix[i + k], b = ix[i + ((k + 1) % 3)]; if (F(a) <= 0) g.push(a); if (F(a) <= 0 !== F(b) <= 0) g.push(cut(a, b)); } for (let k = 2; k < g.length; k++) r.push(g[0], g[k - 1], g[k]); } return r; });
    const weld = () => { const id = new Map(), w = new Int32Array(jw.length); for (let i = 0; i < w.length; i++) { const k = Math.round(pos[i * 3] * 500) + "," + Math.round(pos[i * 3 + 1] * 500) + "," + Math.round(pos[i * 3 + 2] * 500); if (!id.has(k)) id.set(k, id.size); w[i] = id.get(k); } return [w, id.size]; };
    const leg = (i) => pos[i * 3 + 2] < 64;
    for (let L = 0; L < (fine ? 2 : 0); L++) {
      const [w, n] = weld(), v = new Float64Array(n * 3);
      for (let i = 0; i < w.length; i++) for (let k = 0; k < 3; k++) v[w[i] * 3 + k] += nor[i * 3 + k];
      for (let i = 0; i < n * 3; i += 3) { const l = Math.hypot(v[i], v[i + 1], v[i + 2]) || 1; (v[i] /= l), (v[i + 1] /= l), (v[i + 2] /= l); }
      const mid = once((a, b) => add(a, b, 0.5, (i) => v.subarray(w[i] * 3, w[i] * 3 + 3)));
      out = out.map((ix) => { const r = []; for (let i = 0; i < ix.length; i += 3) { const a = ix[i], b = ix[i + 1], c = ix[i + 2]; if (L && !leg(a)) { r.push(a, b, c); continue; } const e = mid(a, b), f = mid(b, c), g = mid(c, a); r.push(a, e, g, e, b, f, g, f, c, e, f, g); } return r; });
    }
    if (fine) { // ひざの曲がりを丸く: 足の骨の重みを、となりの点とならす
      const [w, n] = weld(), R = Array.from({ length: n }, () => new Set()); let M = Array(n);
      for (let i = 0; i < w.length; i++) if (leg(i)) M[w[i]] = jw[i];
      for (const ix of out) for (let i = 0; i < ix.length; i += 3) if (leg(ix[i])) for (let k = 0; k < 3; k++) { const a = w[ix[i + k]], b = w[ix[i + ((k + 1) % 3)]]; R[a].add(b), R[b].add(a); }
      for (let it = 0; it < 14; it++) { const Q = M; M = Q.map((m, i) => { if (!m || !R[i].size) return m; const o = new Map(), s = 0.5 / R[i].size; for (const [k, v] of m) o.set(k, v * 0.5); for (const r of R[i]) for (const [k, v] of Q[r]) o.set(k, (o.get(k) || 0) + v * s); return o; }); }
      for (let i = 0; i < w.length; i++) if (M[w[i]] && leg(i)) jw[i] = M[w[i]];
    }
    const n = jw.length, sq = (x) => { x = Math.max(0, Math.min(1, (x + 1) / 2)); return 0.4 * x * x * (3 - 2 * x); };
    for (let i = 0; i < n; i++) { const s = sq(cov[i]) / nn; for (let k = 0; k < 3; k++) pos[i * 3 + k] -= nor[i * 3 + k] * s; }
    const ja = new J.a.constructor(n * 4), wa = new W.a.constructor(n * 4);
    jw.forEach((m, i) => { const t = [...m].sort((a, b) => b[1] - a[1]).slice(0, 4), s = t.reduce((a, b) => a + b[1], 0); let rest = full; t.forEach(([k, v], q) => { const x = full === 1 ? v / s : Math.round((v / s) * full); (ja[i * 4 + q] = k), (wa[i * 4 + q] = x), (rest -= x); }); wa[i * 4] += rest; });
    return { at: { position: P.a.constructor.from(pos), normal: N.a.constructor.from(nor, (v) => (nn > 1 ? Math.round(v) : v)), uv: uv.a.constructor.from(tex), joints: ja, weights: wa }, lists: out.map((r) => Uint16Array.from(r)) };
  }
  // three.js の体(list: 体の部分。点の並びは、みんなで1つ)
  function trim(THREE, d, list, fine = true) {
    const G = list[0].geometry.attributes, N = { position: 3, normal: 3, uv: 2, skinIndex: 4, skinWeight: 4 }, KEY = { skinIndex: "joints", skinWeight: "weights" };
    if (G.position.count !== d.nb || list.reduce((a, o) => a + o.geometry.index.count / 3, 0) !== d.nt || list.some((o) => Object.keys(N).some((k) => !o.geometry.attributes[k] || o.geometry.attributes[k].array !== G[k].array))) return false; // ちがうモデルなら、何もしない
    const at = {};
    for (const k in N) at[KEY[k] || k] = { a: G[k].array, n: N[k] };
    const r = skin(d, at, list.map((o) => o.geometry.index.array), fine), A = {};
    for (const k in N) A[k] = new THREE.BufferAttribute(r.at[KEY[k] || k], N[k], G[k].normalized);
    list.forEach((o, i) => { const g = new THREE.BufferGeometry(); for (const k in N) g.setAttribute(k, A[k]); g.setIndex(new THREE.BufferAttribute(r.lists[i], 1)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, -10, 85), 150); o.geometry = g; });
    return true;
  }
  const api = { off: false, load, parse, normals, kOf, VS_K, RAIN, GLSL, KIT, OWN, WET, geometry, material, depth, mesh, skin, trim, bright, still };
  return api;
})();
