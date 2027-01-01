// きれいな絵づくり(シティデュエルの仕上げの処理)
// 3Dの街をいったん「明るさの幅が広い絵」(16bitの小数・4倍のなめらかな縁)に描いて、そのあと画面いっぱいの四角で
//   1) 物のすきま・足もとの陰(奥行きから作る。半分の細かさ)
//   2) 明るい所のにじみ(街灯・窓の明かり・ライト・太陽のまわり)
//   3) フィルムのような色の出し方・時間帯ごとの色あい・四すみを少し暗く・色の段々を消す細かいノイズ
//   4) 速さのぶれ(レースが motion() で強さを渡したときだけ): 進む先の一点から外へ、画面のはしほど長く流す
//   5) ぬれた道(「雨の夜」のとき wet() で渡されたときだけ): 道の点から光をはね返した先を、描き終わった画面の中で探して映す
// をかけて画面に出す。街そのものの描き方(形・枚数・遠くの省略)は変えない。
// WebGL2 と小数の描き先が使えない端末、シェーダーが作れなかった端末では何もしない(今までどおりの描き方に戻る)。
const Post = (() => {
  let R = null, T = null, ok = null, want = false, why = "";
  let W = 0, H = 0, sceneRT = null, aoRT = null, aoRT2 = null, bloomD = [], bloomU = [], quad = null, qScene = null, qCam = null, M = null;
  // 速さのぶれ: 強さ(0〜0.15。画面のはしで、流れの中心までの長さの何割を流すか)・進む向き(世界の向き)・流さない近さ(m)
  let wetRT = null, wetC = [], wetO = null; // ぬれた道: 描き先・縦に縮めた絵4枚・いまの値(wet() で渡された物。null なら使わない)
  let mbRT = null, mbRT2 = null, mbAmt = 0, mbKeep = 2, mbForce = false, mbNow = 0, mbKeepRT = false, tinyRT = null;
  const mbDir = [1, 0, 0];
  let prevTM = 0, inFrame = false, time = "day", passes = 0;
  const LEVELS = 4; // にじみの段の数(1/4 → 1/32。小さな絵なので軽い)
  const sunView = { x: 0, y: 1, z: 0 };
  // 時間帯ごとの仕上げ。exp=明るさ, con=めりはり, sat=あざやかさ, lift/gain=暗い所・明るい所の色, bloom=にじみの強さ, thr=にじみ始める明るさ,
  // ao=陰の濃さ, vig=四すみの暗さ, haze=太陽の方角のかすみ(色・強さ)
  const LOOK = {
    day: { exp: 1.05, con: 1.05, sat: 1.1, lift: [0.0, 0.004, 0.012], gain: [1.03, 1.0, 0.95], bloom: 0.12, thr: 1.2, sky: 0.3, ao: 1.0, vig: 0.2, haze: [1.0, 0.93, 0.8, 0.1] },
    dusk: { exp: 1.24, con: 1.06, sat: 1.14, lift: [0.004, 0.002, 0.02], gain: [1.05, 0.99, 0.93], bloom: 0.25, thr: 1.12, sky: 0.45, ao: 0.95, vig: 0.26, haze: [1.0, 0.62, 0.34, 0.3] },
    night: { exp: 1.55, con: 1.05, sat: 1.08, lift: [0.0, 0.003, 0.014], gain: [0.98, 1.0, 1.05], bloom: 0.32, thr: 0.85, sky: 0.25, ao: 0.85, vig: 0.3, haze: [0.5, 0.6, 1.0, 0.0] },
    rain: { exp: 1.6, con: 1.03, sat: 1.14, lift: [0.0012, 0.0014, 0.003], gain: [1.01, 1.0, 1.0], bloom: 0.42, thr: 0.85, sky: 0.2, ao: 0.85, vig: 0.32, haze: [0.5, 0.6, 1.0, 0.0] },
  };

  const VERT = "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";
  // 奥行きの絵の値(0〜1)を、カメラからの距離(m)に直す
  const DEPTH = `
    uniform sampler2D tDepth; uniform vec2 uNF; uniform vec2 uTan;
    float viewZ(vec2 uv){ float d = texture2D(tDepth, uv).x; float z = d * 2.0 - 1.0; return 2.0 * uNF.x * uNF.y / (uNF.y + uNF.x - z * (uNF.y - uNF.x)); }
    vec3 viewPos(vec2 uv, float z){ return vec3((uv * 2.0 - 1.0) * uTan * z, -z); }
  `;
  // 1) すきまの陰: その点から見える空の広さを数える。画面の3つの向きに、左右3か所ずつ奥行きを見て、いちばん高くさえぎる物の角度を出し、
  //    角度から「見えている空の割合」を式で計算する(地平線の角度を使うやり方)。まっすぐな壁と壁の角で、ちょうど半分になる
  //    (前は、近くに物がある点を数えて4.2倍していたので、少しの段差でも真っ黒になり、壁の角に黒くぼやけた帯が出ていた)
  const AO_FRAG = `
    varying vec2 vUv; uniform vec2 uPx; uniform vec2 uPxD; uniform float uRad;
    ${DEPTH}
    // 奥行きの絵の「点の真ん中」に合わせる(ずれたまま位置を計算すると、ねた面に縞が出る)
    vec2 snap(vec2 uv){ return (floor(uv / uPxD) + 0.5) * uPxD; }
    float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
    // uv の所にある物が、空をどこまでさえぎるか(視線の向きから測った角度の cos)。lo: 面そのものの傾きでさえぎられる所
    float hz(vec2 uv, vec3 P, vec3 V, vec3 N, float lo, float bias){
      vec2 u = snap(uv);
      vec3 v = viewPos(u, viewZ(u)) - P;
      float l = length(v) + 1e-4;
      v /= l;
      // 遠い物ほど効かせない。平らな面は陰にしない(遠くほど、奥行きの粗さの分をゆるく)
      float w = clamp((uRad - l) / (uRad * 0.65), 0.0, 1.0) * smoothstep(bias, bias + 0.1, dot(N, v));
      return mix(lo, max(lo, dot(v, V)), w);
    }
    void main(){
      vec2 uv0 = snap(vUv);
      float z = viewZ(uv0);
      if (z > 150.0) { gl_FragColor = vec4(1.0, z, 0.0, 1.0); return; } // 遠くは陰をつけない(奥行きが粗くなるので)
      vec3 P = viewPos(uv0, z), V = normalize(-P);
      // 面の向きは、となりの点との差から(左右・上下それぞれ、奥行きの差が小さいほうを使う。物の縁で向きが乱れないように)
      vec2 dx = vec2(uPxD.x, 0.0), dy = vec2(0.0, uPxD.y);
      float zl = viewZ(uv0 - dx), zr = viewZ(uv0 + dx), zd = viewZ(uv0 - dy), zu = viewZ(uv0 + dy);
      vec3 ddx = abs(zl - z) < abs(zr - z) ? P - viewPos(uv0 - dx, zl) : viewPos(uv0 + dx, zr) - P;
      vec3 ddy = abs(zd - z) < abs(zu - z) ? P - viewPos(uv0 - dy, zd) : viewPos(uv0 + dy, zu) - P;
      vec3 N = normalize(cross(ddx, ddy));
      float rpx = clamp(uRad / (z * uTan.y * 2.0), 0.004, 0.16); // 画面の高さに対する半径
      float n0 = ign(gl_FragCoord.xy), n1 = ign(gl_FragCoord.yx + 37.5), vis = 0.0, bias = 0.04 + 0.01 * z;
      vec2 asp = vec2(uTan.y / uTan.x, 1.0);
      for (int s = 0; s < 3; s++) {
        float phi = (float(s) + n0) * 1.04719755;
        vec2 om = vec2(cos(phi), sin(phi));
        vec3 D = vec3(om, 0.0), O = D - dot(D, V) * V, A = normalize(cross(O, V)), pN = N - A * dot(N, A);
        float lp = length(pN) + 1e-5, cN = clamp(dot(pN, V) / lp, 0.0, 1.0), n = (dot(O, pN) < 0.0 ? -1.0 : 1.0) * acos(cN), sn = sin(n);
        float l1 = cos(n + 1.5707963), l0 = cos(n - 1.5707963), h1 = l1, h0 = l0;
        for (int k = 0; k < 3; k++) {
          float r = (float(k) + n1) / 3.0;
          vec2 o = om * asp * rpx * (r * r + 0.012);
          h1 = max(h1, hz(uv0 + o, P, V, N, l1, bias));
          h0 = max(h0, hz(uv0 - o, P, V, N, l0, bias));
        }
        float a1 = acos(clamp(h1, -1.0, 1.0)), a0 = -acos(clamp(h0, -1.0, 1.0));
        vis += lp * (2.0 * cN + 2.0 * (a0 + a1) * sn - cos(2.0 * a0 - n) - cos(2.0 * a1 - n)) * 0.25;
      }
      float ao = clamp(vis / 3.0, 0.0, 1.0);
      ao = mix(ao, 1.0, smoothstep(70.0, 150.0, z));
      gl_FragColor = vec4(ao, z, 0.0, 1.0);
    }`;
  // 陰のぼかし(奥行きが近い所どうしだけ混ぜる。物の輪郭をまたがない)
  const AOBLUR_FRAG = `
    varying vec2 vUv; uniform sampler2D tAO; uniform vec2 uPx;
    void main(){
      vec4 c = texture2D(tAO, vUv); float z = c.g, s = c.r, w = 1.0, t = 1.0 / (0.04 * z + 0.02);
      for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
        if ((i == 0 && j == 0) || (i * i + j * j > 5)) continue; // 真ん中と四すみは除く(20か所)
        vec4 a = texture2D(tAO, vUv + uPx * vec2(float(i), float(j)));
        float wa = (1.0 - 0.12 * float(i * i + j * j)) * max(0.0, 1.0 - abs(a.g - z) * t);
        s += a.r * wa; w += wa;
      }
      gl_FragColor = vec4(s / w, z, 0.0, 1.0);
    }`;
  // フィルムの色の出し方と、空の点の色の戻し方
  const FILM_GLSL = `
    vec3 RRTAndODTFit(vec3 v){ vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
    // three.js の ACESFilmicToneMapping と同じ式(切ったときと明るさがそろうように)
    vec3 aces(vec3 color){
      const mat3 inM = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
      const mat3 outM = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
      color *= 1.0 / 0.6; color = inM * color; color = RRTAndODTFit(color); color = outM * color; return clamp(color, 0.0, 1.0);
    }
    // 空の点(js/sky.js が「仕上げの前の明るさ」で描いたもの)。c は明るさ(exposure)をかけたあと。1.2 をこえた分はちぢめてあるので、元へ戻す
    vec3 skyOut(vec3 c){ float m = max(c.r, max(c.g, c.b)); return m > 1.2 ? c * ((1.2 + (m - 1.2) / 0.12) / m) : c; }`;
  // 2) にじみ: 明るい所だけ取り出す → 小さくしながらぼかす → 大きくしながら足し戻す
  const BRIGHT_FRAG = `
    varying vec2 vUv; uniform sampler2D tColor; uniform sampler2D tDepth; uniform float uThr; uniform float uExp; uniform float uSky, uSkyH; uniform vec2 uPx;
    ${FILM_GLSL}
    vec3 pick(vec2 uv){
      vec3 c = texture2D(tColor, uv).rgb; float d = texture2D(tDepth, uv).x;
      float l = max(c.r, max(c.g, c.b));
      if (d >= 0.9999999) {
        // 空は、画面で見える色(0〜1。太陽は1より明るい)にして、太陽や明るい雲だけ
        if (uSkyH > 0.5) { if (l * uExp < 1.1) return vec3(0.0); c = skyOut(c * uExp); c = aces(c) + max(c - 5.9, 0.0); l = max(c.r, max(c.g, c.b)); }
        return c * smoothstep(0.8, 1.0, l) * uSky;
      }
      c *= uExp; l *= uExp;
      float k = max(0.0, l - uThr) / max(l, 1e-4);
      return min(c * k, vec3(6.0));
    }
    void main(){
      // 1/4 の絵の1点 = もとの絵の 4×4 点。2×2 ずつ4か所を見て、小さな明かりも取りこぼさない
      vec3 s = pick(vUv + uPx * vec2(-1.0, -1.0)) + pick(vUv + uPx * vec2(1.0, -1.0)) + pick(vUv + uPx * vec2(-1.0, 1.0)) + pick(vUv + uPx * vec2(1.0, 1.0));
      gl_FragColor = vec4(s * 0.25, 1.0);
    }`;
  const DOWN_FRAG = `
    varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uPx;
    void main(){
      vec3 s = texture2D(tSrc, vUv).rgb * 4.0;
      s += texture2D(tSrc, vUv + uPx * vec2(-1.0, -1.0)).rgb + texture2D(tSrc, vUv + uPx * vec2(1.0, -1.0)).rgb + texture2D(tSrc, vUv + uPx * vec2(-1.0, 1.0)).rgb + texture2D(tSrc, vUv + uPx * vec2(1.0, 1.0)).rgb;
      gl_FragColor = vec4(s / 8.0, 1.0);
    }`;
  const UP_FRAG = `
    varying vec2 vUv; uniform sampler2D tSrc; uniform sampler2D tAdd; uniform vec2 uPx;
    void main(){
      vec3 s = texture2D(tSrc, vUv + uPx * vec2(-1.0, 0.0)).rgb + texture2D(tSrc, vUv + uPx * vec2(1.0, 0.0)).rgb + texture2D(tSrc, vUv + uPx * vec2(0.0, -1.0)).rgb + texture2D(tSrc, vUv + uPx * vec2(0.0, 1.0)).rgb;
      s = s * 2.0 + texture2D(tSrc, vUv + uPx * vec2(-1.0, -1.0)).rgb + texture2D(tSrc, vUv + uPx * vec2(1.0, -1.0)).rgb + texture2D(tSrc, vUv + uPx * vec2(-1.0, 1.0)).rgb + texture2D(tSrc, vUv + uPx * vec2(1.0, 1.0)).rgb;
      gl_FragColor = vec4(s / 12.0 + texture2D(tAdd, vUv).rgb, 1.0);
    }`;
  // 5) ぬれた道。道の面(uAt を通り、向きが uUp の平らな面)の近くで上を向いた所だけを、水でぬれた色にして、まわりの景色を映す。
  //    水たまり(鏡に近い。雨つぶの波紋が広がる)と、ぬれたアスファルト(ざらざらなので、光が縦に長くのびる)を、街の中の位置から決めたもようで分ける。
  //    映る物は、はね返った光の道すじを画面の上でたどり、奥行きの絵に当たった所の色。画面の外の物は映せないので、uOut の色にする。
  //    縦にのびる光は、縦の向きにだけ縮めた絵(tC0〜tC3)を、はね返る先の上下に7か所読んで作る(横にはにじまない)
  const WET_LAMPS = 15; // js/city.js の NLW + 1
  const WET_FRAG = `#define WET_LAMPS ${WET_LAMPS}
    varying vec2 vUv; uniform sampler2D tColor, tAO, tC0, tC1, tC2, tC3;
    uniform mat4 uVW; uniform vec3 uUp, uAt, uOut; uniform vec4 uWet; uniform float uCov; uniform vec2 uPxD; uniform vec4 uLampW[WET_LAMPS];
    ${DEPTH}
    float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
    float h12(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    vec3 h32(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yzz) * q.zyx); }
    float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h12(i), h12(i + vec2(1.0, 0.0)), f.x), mix(h12(i + vec2(0.0, 1.0)), h12(i + 1.0), f.x), f.y); }
    // 雨つぶの波紋: ます目ごとに1つ、広がって消える輪。輪の斜面の向きを返す
    vec2 ripple(vec2 p, float t){
      vec2 r = vec2(0.0);
      for (int i = 0; i < 3; i++) {
        float fi = float(i);
        vec2 q = p * (2.3 + fi * 1.1) + fi * 19.7, c = floor(q);
        vec3 h = h32(c + fi * 37.0);
        float u = t * (1.1 + 0.7 * h.z) + h.x * 9.0, n = floor(u), k = u - n;
        vec3 g = h32(c + n * 7.3 + fi * 11.0);
        vec2 d = q - c - 0.5 - (g.xy - 0.5) * 0.36;
        float l = length(d) + 1e-4, R = 0.02 + k * 0.29;
        r += d / l * sin((l - R) * 62.0) * smoothstep(0.075, 0.0, abs(l - R)) * (1.0 - k) * (1.0 - k) * step(0.25, g.z);
      }
      return r;
    }
    vec3 tap(vec2 u, float l){
      u = clamp(u, vec2(0.001), vec2(0.999));
      if (l < 1.0) return mix(texture2D(tC0, u).rgb, texture2D(tC1, u).rgb, l);
      if (l < 2.0) return mix(texture2D(tC1, u).rgb, texture2D(tC2, u).rgb, l - 1.0);
      return mix(texture2D(tC2, u).rgb, texture2D(tC3, u).rgb, min(1.0, l - 2.0));
    }
    // 街灯などの明かりが、ぬれた面のこまかいざらつきで、こちらへ縦に長くのびる光(GGX の式)。wp: 街の中の位置、v: こちらへの向き、a: ざらつき
    vec3 lampSpec(vec3 wp, vec3 v, vec3 n, float a){
      vec3 s = vec3(0.0); float nv = max(dot(n, v), 0.03);
      for (int i = 0; i < WET_LAMPS - 1; i++) {
        vec3 l = uLampW[i].xyz - wp; float d2 = dot(l, l), w = uLampW[i].w;
        if (d2 > 3600.0 || w == 0.0) continue;
        float d = sqrt(d2 + 1e-3); l /= d;
        float nl = dot(n, l); if (nl < 0.004) continue;
        vec3 h = normalize(l + v);
        float nh = max(dot(n, h), 0.0), lh = max(dot(l, h), 0.0), r = min(1.0, a + (w < 0.0 ? 1.6 : 0.25) / d), r2 = r * r, q = nh * nh * (r2 - 1.0) + 1.0; // r: 明かりの大きさの分だけ、ぼかす
        float D = r2 / (3.1416 * q * q) * (a * a) / r2, G = 0.5 / (nl * sqrt(nv * nv * (1.0 - r2) + r2) + nv * sqrt(nl * nl * (1.0 - r2) + r2)), F = 0.02 + 0.98 * pow(1.0 - lh, 5.0);
        float e = abs(w) * (0.03 + 0.97 * smoothstep(-0.05, 0.42, l.y)) / (1.0 + d2 / 42.0) * (1.0 - smoothstep(2000.0, 3600.0, d2));
        float q2 = e * D * G * F * nl * 6.0;
        s += (w < 0.0 ? vec3(0.86, 0.94, 1.0) * 0.6 : vec3(1.0, 0.86, 0.66)) * (q2 / (1.0 + q2 * 0.55)); // 明るい所ほど、ゆるく頭打ちにする(白くとばないように)
      }
      return s * uLampW[WET_LAMPS - 1].x;
    }
    void main(){
      vec3 c0 = texture2D(tColor, vUv).rgb;
      gl_FragColor = vec4(c0, 1.0);
      if (texture2D(tDepth, vUv).x >= 0.9999999) return;
      float z = viewZ(vUv);
      if (z > 240.0) return;
      vec3 P = viewPos(vUv, z);
      float lim = 0.34 + max(0.0, z - 14.0) * 0.075, wet = (1.0 - smoothstep(lim, lim * 1.5, abs(dot(P - uAt, uUp)))) * (1.0 - smoothstep(130.0, 240.0, z));
      if (wet < 0.004) return;
      vec2 dx = vec2(uPxD.x, 0.0), dy = vec2(0.0, uPxD.y);
      float zl = viewZ(vUv - dx), zr = viewZ(vUv + dx), zd = viewZ(vUv - dy), zu = viewZ(vUv + dy);
      vec3 ax = abs(zl - z) < abs(zr - z) ? P - viewPos(vUv - dx, zl) : viewPos(vUv + dx, zr) - P;
      vec3 ay = abs(zd - z) < abs(zu - z) ? P - viewPos(vUv - dy, zd) : viewPos(vUv + dy, zu) - P;
      wet *= smoothstep(0.78, 0.94, dot(normalize(cross(ax, ay)), uUp)) * uWet.x;
      if (wet < 0.004) return;
      vec3 V = P / length(P);
      vec2 g = (uVW * vec4(P, 1.0)).xz;
      // 水たまりのもよう: 大きなくぼみと、小さなくぼみ
      float big = vn(g * 0.21) * 0.62 + vn(g * 0.53 + 7.0) * 0.38, pud = smoothstep(0.545, 0.64, big + (vn(g * 2.3 + 3.0) - 0.5) * 0.10);
      // fw: 1画素が、道の上で何m か。アスファルトのつぶ(gr)と波紋(rk)は、画素より細かくなる遠さでは消す(砂あらしのような点々になるので)
      float fw = z * uTan.y * 2.0 * uPxD.y / max(0.12, -dot(V, uUp)), rk = smoothstep(0.045, 0.010, fw) * (uCov > 0.0 ? smoothstep(uCov - 1.5, uCov + 1.5, z) : 1.0), gk = smoothstep(0.024, 0.006, fw);
      float gr = gk > 0.0 ? (vn(mod(g, 64.0) * 62.0) - 0.5) * gk : 0.0;
      vec2 rp = rk > 0.0 ? ripple(g, uWet.y) * rk : vec2(0.0);
      rp = rp * mix(0.03, 0.17, pud) + (vec2(vn(g * 1.7 + 1.0), vn(g * 1.7 + 23.0)) - 0.5) * 0.012;
      vec3 n = normalize(uUp + vec3(rp.x, 0.0, rp.y) * mat3(uVW));
      vec3 r = reflect(V, n);
      float up = dot(r, uUp);
      if (up < 0.012) r = normalize(r + uUp * (0.012 - up));
      // はね返った光を、画面の上のまっすぐな線としてたどる(奥行きは 1/距離 で直線になる)
      float L = r.z > 0.0 ? min(170.0, (z - 0.4) / r.z) : 170.0;
      vec3 E = P + r * L;
      float ze = -E.z, ia = 1.0 / z, ib = 1.0 / ze;
      vec2 b = E.xy / (ze * uTan) * 0.5 + 0.5, dl = b - vUv;
      float tm = 1.0;
      if (dl.y > 0.0) tm = min(tm, (1.0 - vUv.y) / dl.y); else if (dl.y < 0.0) tm = min(tm, -vUv.y / dl.y);
      if (dl.x > 0.0) tm = min(tm, (1.0 - vUv.x) / dl.x); else if (dl.x < 0.0) tm = min(tm, -vUv.x / dl.x);
      // oc: 手前の物(張り出したベランダなど)の裏へ入った所。そのまま最後まで出てこなければ、本当に映る物は見えないので、その手前の物の色で間に合わせる
      float j = ign(gl_FragCoord.xy), lo = 0.0, hi = -1.0, oc = -1.0, zp = z, sp = z;
      for (int i = 0; i < 28; i++) {
        float q = (float(i) + 0.3 + 0.7 * j) / 28.0, t = tm * q * mix(q, 1.0, 0.55), zc = 1.0 / mix(ia, ib, t), zs = viewZ(vUv + dl * t);
        if (zc > zs + 0.015 + zs * 0.002) {
          if (zc < zs + 0.5 + zs * 0.02 + max(0.0, zc - zp)) { hi = t; break; }
          if (oc < 0.0) oc = t;
        } else {
          // この1歩の間に、建物の屋根の線などをこえた: 間を細かく見直す(見落とすと、線のきわに点々が出る)
          if (zs > sp * 1.04 + 0.4 && zc > sp) {
            float a = lo, e = t;
            for (int m = 0; m < 4; m++) {
              float h = 0.5 * (a + e), zh = 1.0 / mix(ia, ib, h), sh = viewZ(vUv + dl * h);
              if (sh > sp * 1.04 + 0.4) e = h; else if (zh > sh + 0.015) { hi = h; break; } else a = h;
            }
            if (hi > 0.0) break;
          }
          lo = t; oc = -1.0;
        }
        zp = zc; sp = zs;
      }
      if (hi < 0.0) hi = oc;
      vec2 uh = b; float k = 1.0, seen = 1.0;
      if (hi > 0.0) {
        for (int i = 0; i < 5; i++) { float t = 0.5 * (lo + hi); if (1.0 / mix(ia, ib, t) > viewZ(vUv + dl * t) + 0.01) hi = t; else lo = t; }
        uh = vUv + dl * hi;
        float zh = 1.0 / mix(ia, ib, hi), la = hi * z / ((1.0 - hi) * ze + hi * z); // la: 光の道のりの中での割合
        k = clamp(la * L / zh, 0.0, 1.3);
      } else {
        // 当たらない: 遠くの空か、画面の外。画面の上へ外れた分だけ、外の色に寄せる
        if (tm < 1.0) { uh = vUv + dl * tm; seen = exp(-max(0.0, r.z > -0.05 ? 3.0 : (r.y / (-r.z * uTan.y)) * 0.5 - 0.5) * 2.2); }
        if (viewZ(clamp(uh, vec2(0.001), vec2(0.999))) < min(9.0, z * 0.8)) seen *= 0.25; // 目の前の選手に隠れて見えない所
      }
      float sg = mix(0.085, 0.010, pud), sv = sg * k / uTan.y; // 縦のひろがり(画面の高さに対する割合)
      float pxs = sv * 0.62 / uPxD.y, lv = clamp(log2(max(pxs, 1.0) / 4.0), 0.0, 3.0), o0 = ign(gl_FragCoord.yx + 41.3) - 0.5, ws = 0.0;
      vec3 rc = vec3(0.0);
      for (int i = -3; i <= 3; i++) {
        float o = (float(i) + o0) * 0.62, w = exp(-0.5 * o * o);
        rc += tap(uh + vec2(0.0, o * sv), lv) * w; ws += w;
      }
      rc /= ws;
      rc = mix(texture2D(tColor, clamp(uh, vec2(0.001), vec2(0.999))).rgb, rc, smoothstep(0.6, 3.0, pxs));
      rc = mix(uOut, min(rc, vec3(7.0)), seen);
      // 水の面で はね返る割合: 浅い角度ほど強い。ざらざらな面では、少し弱い
      float cs = max(-dot(V, n), 0.0), ce = min(1.0, cs + sg * 0.55), F = 0.02 + 0.98 * pow(1.0 - ce, 5.0);
      F *= mix(uWet.z * (1.0 + gr * 1.5), 1.0, pud);
      float ao = texture2D(tAO, vUv).r;
      mat3 M3 = mat3(uVW);
      vec3 ls = lampSpec((uVW * vec4(P, 1.0)).xyz, -(M3 * V), M3 * n, mix(0.20, 0.055, pud)) * uWet.w * (1.0 + gr * 1.6);
      vec3 c = c0 * mix(0.55 + gr * 0.12, 0.34, pud) * ao + (rc * min(F, 1.0) + ls) * mix(1.0, ao, 0.35);
      gl_FragColor = vec4(mix(c0, c, wet), 1.0 - wet); // a: あとで陰をかける割合(ここでは、もうかけた)
    }`;
  // 街の絵を、縦横 1/4 に縮める(明るすぎる点は、おさえる)・縦だけを半分に縮める
  const SHRINK_FRAG = `
    varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uPx; uniform float uMax;
    void main(){
      vec3 s = min(texture2D(tSrc, vUv + uPx * vec2(-1.0, -1.0)).rgb, uMax) + min(texture2D(tSrc, vUv + uPx * vec2(1.0, -1.0)).rgb, uMax) + min(texture2D(tSrc, vUv + uPx * vec2(-1.0, 1.0)).rgb, uMax) + min(texture2D(tSrc, vUv + uPx * vec2(1.0, 1.0)).rgb, uMax);
      gl_FragColor = vec4(s * 0.25, 1.0);
    }`;
  // 3) 仕上げ: 陰をかける → にじみを足す → フィルムの色の出し方 → 色あい → 四すみ → 画面の色(sRGB)に直す → 段々を消すノイズ
  const HASH_GLSL = "float hash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }"; // 点ごとの細かいノイズ
  const FINAL_FRAG = `
    varying vec2 vUv; uniform sampler2D tColor; uniform sampler2D tAO; uniform sampler2D tBloom;
    uniform vec2 uPxAO; uniform float uExp, uCon, uSat, uBloom, uAO, uVig, uDbg, uWetA, uMk, uSkyH; uniform vec3 uLift, uGain, uSunV; uniform vec4 uHaze;
    ${DEPTH}
    ${FILM_GLSL}
    vec3 toSRGB(vec3 c){ return mix(pow(c, vec3(0.41666)) * 1.055 - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308)))); }
    ${HASH_GLSL}
    void main(){
      vec4 ca = texture2D(tColor, vUv);
      vec3 c = ca.rgb;
      float d = texture2D(tDepth, vUv).x, z = viewZ(vUv);
      bool sky = d >= 0.9999999;
      vec3 bloom = texture2D(tBloom, vUv).rgb * uBloom;
      vec3 o; float dbg = 1.0;
      if (sky) {
        o = uSkyH > 0.5 ? aces(skyOut(c * uExp) + bloom * uExp) : c + bloom; // 街の空は、街と同じ明るさで描いてある。ほかの世界の空は、描いた色のまま
      } else {
        // 陰は半分の細かさで作ってあるので、奥行きが近い点を選んで拾う(輪郭ににじませない)
        float ao = 0.0, w = 0.0;
        vec2 base = (floor(vUv / uPxAO - 0.5) + 0.5) * uPxAO, f = fract(vUv / uPxAO - 0.5);
        for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) {
          vec4 a = texture2D(tAO, base + vec2(float(i), float(j)) * uPxAO);
          float wb = (i == 0 ? 1.0 - f.x : f.x) * (j == 0 ? 1.0 - f.y : f.y);
          float wi = (wb + 0.02) * max(0.02, 1.0 - abs(a.g - z) / (0.05 * z + 0.03));
          ao += a.r * wi; w += wi;
        }
        ao /= w;
        // まわりの面ではね返って届く光の分だけ、陰をうすくする(明るさ4割ほどの壁・道どうしのとき)
        ao = max(ao, ((ao * 0.484 - 1.276) * ao + 1.792) * ao);
        dbg = ao;
        float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
        ao = mix(1.0, ao, uAO * (1.0 - smoothstep(2.0, 5.0, lum)) * mix(1.0, ca.a, uWetA)); // 光っている所(窓・ライト)は暗くしない。ぬれた道は、もうかけてある
        c *= mix(vec3(ao), vec3(1.0), vec3(0.0, 0.015, 0.05) * (1.0 - ao)); // 陰は少しだけ青く(空の光が回りこむ分)
        // 太陽の方角の、遠くのかすみ(空気が光って見える分)
        vec3 ray = normalize(vec3((vUv * 2.0 - 1.0) * uTan, -1.0));
        float toSun = pow(max(dot(ray, uSunV), 0.0), 6.0);
        c += uHaze.rgb * uHaze.a * toSun * (1.0 - exp(-z * 0.006));
        o = aces((c + bloom) * uExp);
      }
      o = mix(o, vec3(dbg), uDbg); // 調べる用: 陰だけを見る
      // 色あい: 暗い所と明るい所に別々の色をのせ、めりはりとあざやかさを少しだけ足す
      o = o * uGain + uLift * (1.0 - o);
      float l = dot(o, vec3(0.2126, 0.7152, 0.0722));
      o = mix(vec3(l), o, uSat);
      o = clamp((o - 0.18) * uCon + 0.18, 0.0, 1.0);
      vec2 q = vUv - 0.5;
      o *= 1.0 - uVig * smoothstep(0.25, 0.95, dot(q, q) * 2.0);
      o = toSRGB(clamp(o, 0.0, 1.0));
      o += (hash(gl_FragCoord.xy) + hash(gl_FragCoord.xy + 17.3) - 1.0) / 255.0;
      gl_FragColor = vec4(o, step(uMk, z)); // a = 速さのぶれで流してよい所(近い物は 0)。流さないときは uMk = 0 で、いつも 1
    }`;

  // 4) 速さのぶれ: 仕上げた絵を、流れの中心(進む先が画面に映る点)から外へ向けて、少しずつずらして重ねる。
  //    はしほど長く流れ、まん中は流さない。近い物(自分の体・ハンドル・すぐ横の選手)は流さず、遠くの物の上にもにじませない。
  //    文字・計器(HUD)は HTML なので流れない。
  //    2回に分ける: 1回目は8枚を粗く(流す長さの 1/8 ずつ)、2回目はその間を8枚で埋める = 64枚を重ねたのと同じなめらかさ。
  //    前は10枚を1回で、点ごとに始まりをずらして間をごまかしていたので、長く流れる窓や看板に網目が見えていた。
  //    近い物かどうかは、仕上げの絵の透明度(a)に入れてあるので、1枚につき1回読むだけで済む
  const MB_FRAG = `
    varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uC; uniform float uAmt, uAsp, uKeep, uLast;
    ${DEPTH}
    ${HASH_GLSL}
    void main(){
      vec4 c = texture2D(tSrc, vUv);
      vec2 d = vUv - uC;
      float k = uAmt * smoothstep(0.12, 0.9, length(d * vec2(uAsp, 1.0))) * smoothstep(uKeep, uKeep * 1.6 + 1.0, viewZ(vUv));
      if (k >= 0.0004) {
        vec2 st = d * k * mix(1.0, 0.125, uLast);
        vec4 s = vec4(c.rgb, 1.0) * 0.002;
        for (int i = 0; i < 8; i++) {
          vec4 t = texture2D(tSrc, clamp(vUv - st * ((float(i) + 0.5) / 8.0 - 0.5), vec2(0.0), vec2(1.0)));
          s += vec4(t.rgb, 1.0) * t.a;
        }
        c.rgb = s.rgb / s.a;
        c.rgb += (hash(gl_FragCoord.xy) + hash(gl_FragCoord.xy + 17.3) - 1.0) * uLast / 255.0; // 空のなだらかな色に、段が見えないように
      }
      gl_FragColor = vec4(c.rgb, max(c.a, uLast));
    }`;

  // 画面にそのまま出したい色(写真など。0〜1)を、仕上げ(フィルムの色の出し方)を通ったあと同じ色に戻るような値に直す。e = 明るさ(exposure)
  const INV_GLSL = `
    vec3 postInv(vec3 c, float e){
      c = clamp(c, 0.0, 1.0);
      c = mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, vec3(lessThanEqual(c, vec3(0.04045))));
      const mat3 outI = mat3(vec3(0.643038, 0.059269, 0.005962), vec3(0.311187, 0.931436, 0.063929), vec3(0.045775, 0.009295, 0.930118));
      const mat3 inI = mat3(vec3(1.764741, -0.147028, -0.036337), vec3(-0.675778, 1.160252, -0.162436), vec3(-0.088963, -0.013224, 1.198773));
      vec3 y = clamp(outI * c, 0.0, 0.985);
      vec3 a = 1.0 - 0.983729 * y, b = 0.0245786 - 0.432951 * y, k = -(0.000090537 + 0.238081 * y);
      vec3 x = (-b + sqrt(max(b * b - 4.0 * a * k, 0.0))) / (2.0 * a);
      return max(inI * x, 0.0) * 0.6 / e;
    }`;
  function mat(frag, uniforms) {
    return new T.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, toneMapped: false, fog: false });
  }
  function rt(w, h, type, filter) {
    const t = new T.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), { type, format: T.RGBAFormat, minFilter: filter, magFilter: filter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false });
    t.texture.generateMipmaps = false;
    return t;
  }
  // 街を描く先(16bitの小数・4倍のなめらかな縁・奥行きつき)
  function sceneTarget(w, h) {
    const t = new T.WebGLRenderTarget(w, h, { type: T.HalfFloatType, format: T.RGBAFormat, minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: true, stencilBuffer: false, generateMipmaps: false, samples: 4 });
    t.depthTexture = new T.DepthTexture(w, h, T.UnsignedIntType);
    t.depthTexture.minFilter = t.depthTexture.magFilter = T.NearestFilter;
    return t;
  }
  function build() {
    const V2 = T.Vector2, HF = T.HalfFloatType;
    sceneRT = sceneTarget(4, 4);
    aoRT = rt(2, 2, HF, T.NearestFilter); // r=陰, g=距離(m)
    aoRT2 = rt(2, 2, HF, T.NearestFilter);
    for (let i = 0; i < LEVELS; i++) bloomD.push(rt(2, 2, HF, T.LinearFilter)), bloomU.push(rt(2, 2, HF, T.LinearFilter));
    const dep = () => ({ tDepth: { value: sceneRT.depthTexture }, uNF: { value: new V2(0.3, 1400) }, uTan: { value: new V2(1, 1) } });
    M = {
      ao: mat(AO_FRAG, { ...dep(), uPx: { value: new V2() }, uPxD: { value: new V2() }, uRad: { value: 1.8 } }),
      blur: mat(AOBLUR_FRAG, { tAO: { value: null }, uPx: { value: new V2() } }),
      bright: mat(BRIGHT_FRAG, { tColor: { value: sceneRT.texture }, tDepth: { value: sceneRT.depthTexture }, uThr: { value: 1 }, uExp: { value: 1 }, uSky: { value: 0.3 }, uSkyH: { value: 0 }, uPx: { value: new V2() } }),
      down: mat(DOWN_FRAG, { tSrc: { value: null }, uPx: { value: new V2() } }),
      up: mat(UP_FRAG, { tSrc: { value: null }, tAdd: { value: null }, uPx: { value: new V2() } }),
      fin: mat(FINAL_FRAG, { ...dep(), tColor: { value: sceneRT.texture }, tAO: { value: aoRT2.texture }, tBloom: { value: bloomU[0].texture }, uPxAO: { value: new V2() }, uExp: { value: 1.25 }, uCon: { value: 1 }, uSat: { value: 1 }, uBloom: { value: 0.1 }, uSkyH: { value: 0 }, uAO: { value: 0.8 }, uWetA: { value: 0 }, uVig: { value: 0.2 }, uDbg: { value: 0 }, uMk: { value: 0 }, uLift: { value: new T.Vector3() }, uGain: { value: new T.Vector3(1, 1, 1) }, uSunV: { value: new T.Vector3(0, 1, 0) }, uHaze: { value: new T.Vector4(1, 1, 1, 0) } }),
      wet: mat(WET_FRAG, { ...dep(), tColor: { value: sceneRT.texture }, tAO: { value: aoRT2.texture }, tC0: { value: null }, tC1: { value: null }, tC2: { value: null }, tC3: { value: null }, uVW: { value: new T.Matrix4() }, uUp: { value: new T.Vector3(0, 1, 0) }, uAt: { value: new T.Vector3() }, uOut: { value: new T.Vector3() }, uWet: { value: new T.Vector4(0, 0, 0.6, 0) }, uCov: { value: 0 }, uPxD: { value: new V2() }, uLampW: { value: Array.from({ length: WET_LAMPS }, () => new T.Vector4()) } }),
      shr: mat(SHRINK_FRAG, { tSrc: { value: null }, uPx: { value: new V2() }, uMax: { value: 9 } }),
      mb: mat(MB_FRAG, { ...dep(), tSrc: { value: null }, uC: { value: new V2(0.5, 0.5) }, uAmt: { value: 0 }, uAsp: { value: 1 }, uKeep: { value: 2 }, uLast: { value: 1 } }),
    };
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    g.setAttribute("uv", new T.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    quad = new T.Mesh(g, M.fin);
    quad.frustumCulled = false;
    qScene = new T.Scene();
    qScene.add(quad);
    qCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }
  function resize(w, h) {
    W = w;
    H = h;
    sceneRT.setSize(w, h);
    if (mbRT) mbRT.setSize(w, h), mbRT2.setSize(w, h);
    if (wetRT) wetSize();
    const hw = Math.ceil(w / 2), hh = Math.ceil(h / 2);
    aoRT.setSize(hw, hh);
    aoRT2.setSize(hw, hh);
    let bw = Math.ceil(w / 4), bh = Math.ceil(h / 4);
    for (let i = 0; i < LEVELS; i++) {
      bloomD[i].setSize(bw, bh);
      bloomU[i].setSize(bw, bh);
      bw = Math.max(1, Math.ceil(bw / 2));
      bh = Math.max(1, Math.ceil(bh / 2));
    }
  }
  function wetSize() {
    wetRT.setSize(W, H);
    for (let i = 0; i < 4; i++) wetC[i].setSize(Math.max(1, Math.ceil(W / 4)), Math.max(1, Math.ceil(H / (4 << i))));
  }
  function dropWet() {
    for (const t of [wetRT, ...wetC]) t.dispose();
    (wetRT = null), (wetC = []);
  }
  // ぬれた道を描いて、その絵を返す(街の絵のかわりに、このあとの仕上げで使う)
  function wetPass(camera) {
    const HF = T.HalfFloatType, u = M.wet.uniforms, o = wetO, e = camera.matrixWorldInverse.elements;
    if (!wetRT) {
      wetRT = rt(4, 4, HF, T.LinearFilter);
      for (let i = 0; i < 4; i++) wetC.push(rt(2, 2, HF, T.LinearFilter));
      wetSize();
    }
    let src = sceneRT, px = [1 / W, 1 / H];
    for (let i = 0; i < 4; i++) {
      M.shr.uniforms.tSrc.value = src.texture;
      M.shr.uniforms.uPx.value.set(i ? 0 : px[0], i ? 0.5 / src.height : px[1]);
      pass(M.shr, wetC[i]);
      u["tC" + i].value = (src = wetC[i]).texture;
    }
    const [x, y, z] = o.p, [a, b, c] = o.n;
    u.uVW.value.copy(camera.matrixWorld);
    u.uAt.value.set(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]);
    u.uUp.value.set(e[0] * a + e[4] * b + e[8] * c, e[1] * a + e[5] * b + e[9] * c, e[2] * a + e[6] * b + e[10] * c).normalize();
    u.uOut.value.fromArray(o.out || [0.03, 0.035, 0.05]);
    u.uCov.value = o.cover || 0; // 高架の下など: カメラからここまでは、雨つぶの波紋を出さない(m)
    u.uWet.value.set(o.k == null ? 1 : o.k, o.t || 0, o.gain == null ? 0.6 : o.gain, o.lamp ? (o.streak == null ? 1 : o.streak) : 0);
    if (o.lamp) u.uLampW.value = o.lamp;
    u.uPxD.value.set(1 / W, 1 / H);
    u.tAO.value = aoRT2.texture;
    pass(M.wet, wetRT);
    return wetRT;
  }
  function pass(m, target) {
    quad.material = m;
    R.setRenderTarget(target);
    R.render(qScene, qCam);
    passes++;
  }
  // 仕上げの絵を順に作る(街を描いたあと)。target=null なら画面へ
  function chain(camera) {
    const L = LOOK[time] || LOOK.day, hw = aoRT.width, hh = aoRT.height;
    const tan = Math.tan(((camera.fov || 60) * Math.PI) / 360);
    for (const m of [M.ao, M.fin, M.mb, M.wet]) {
      m.uniforms.uNF.value.set(camera.near, camera.far);
      m.uniforms.uTan.value.set(tan * camera.aspect, tan);
    }
    passes = 0;
    // 1) 陰
    M.ao.uniforms.uPx.value.set(1 / hw, 1 / hh);
    M.ao.uniforms.uPxD.value.set(1 / W, 1 / H);
    pass(M.ao, aoRT);
    M.blur.uniforms.tAO.value = aoRT.texture;
    M.blur.uniforms.uPx.value.set(1 / hw, 1 / hh);
    pass(M.blur, aoRT2);
    if (!wetO && wetRT) dropWet(); // 雨の夜をやめたら、絵の置き場を返す
    const base = wetO ? wetPass(camera) : sceneRT; // 5) ぬれた道(にじみの前に。道に映った明かりも、にじむように)
    M.bright.uniforms.tColor.value = M.fin.uniforms.tColor.value = base.texture;
    M.fin.uniforms.uWetA.value = wetO ? 1 : 0;
    // 2) にじみ
    M.bright.uniforms.uPx.value.set(1 / W, 1 / H);
    M.fin.uniforms.uSkyH.value = M.bright.uniforms.uSkyH.value = typeof Sky !== "undefined" && Sky.hdr() ? 1 : 0; // いまの空は、街と同じ明るさで描いてあるか
    M.bright.uniforms.uThr.value = L.thr;
    M.bright.uniforms.uExp.value = L.exp;
    M.bright.uniforms.uSky.value = L.sky;
    pass(M.bright, bloomD[0]);
    for (let i = 1; i < LEVELS; i++) {
      M.down.uniforms.tSrc.value = bloomD[i - 1].texture;
      M.down.uniforms.uPx.value.set(1 / bloomD[i - 1].width, 1 / bloomD[i - 1].height);
      pass(M.down, bloomD[i]);
    }
    for (let i = LEVELS - 2; i >= 0; i--) {
      const src = i === LEVELS - 2 ? bloomD[i + 1] : bloomU[i + 1];
      M.up.uniforms.tSrc.value = src.texture;
      M.up.uniforms.tAdd.value = bloomD[i].texture;
      M.up.uniforms.uPx.value.set(1 / src.width, 1 / src.height);
      pass(M.up, bloomU[i]);
    }
    // 3) 仕上げ
    const u = M.fin.uniforms;
    u.uPxAO.value.set(1 / hw, 1 / hh);
    u.uExp.value = L.exp;
    u.uCon.value = L.con;
    u.uSat.value = L.sat;
    u.uBloom.value = L.bloom;
    u.uAO.value = L.ao;
    u.uVig.value = L.vig;
    u.uLift.value.fromArray(L.lift);
    u.uGain.value.fromArray(L.gain);
    u.uHaze.value.fromArray(L.haze);
    // 太陽の向きを、カメラから見た向きに直す
    const e = camera.matrixWorldInverse.elements, s = sunView;
    u.uSunV.value.set(e[0] * s.x + e[4] * s.y + e[8] * s.z, e[1] * s.x + e[5] * s.y + e[9] * s.z, e[2] * s.x + e[6] * s.y + e[10] * s.z).normalize();
    // 4) 速さのぶれ: 流すときだけ、仕上げをいったん別の絵に描いてから流して画面へ(流さないときは、今までどおり直接画面へ)
    mbNow = motionSetup(camera, e);
    if ((mbNow > 0 || mbForce || mbKeepRT) && !mbRT) (mbRT = rt(W, H, T.UnsignedByteType, T.LinearFilter)), (mbRT2 = rt(W, H, T.UnsignedByteType, T.LinearFilter));
    u.uMk.value = mbNow > 0 ? mbKeep : 0;
    if (mbNow > 0 || mbForce) {
      pass(M.fin, mbRT);
      M.mb.uniforms.tSrc.value = mbRT.texture;
      M.mb.uniforms.uLast.value = 0;
      pass(M.mb, mbRT2);
      M.mb.uniforms.tSrc.value = mbRT2.texture;
      M.mb.uniforms.uLast.value = 1;
      pass(M.mb, null);
    } else pass(M.fin, null);
  }
  // 進む向きを画面の上の点(流れの中心)に直す。横や後ろを向いているとき・中心が画面から大きく外れるときは弱める
  function motionSetup(camera, e) {
    if (!(mbAmt > 0.001)) return 0;
    const d = mbDir, u = M.mb.uniforms;
    const x = e[0] * d[0] + e[4] * d[1] + e[8] * d[2], y = e[1] * d[0] + e[5] * d[1] + e[9] * d[2], z = e[2] * d[0] + e[6] * d[1] + e[10] * d[2];
    if (!(z < -0.2)) return 0;
    const tan = Math.tan(((camera.fov || 60) * Math.PI) / 360), asp = camera.aspect || W / Math.max(1, H);
    let cx = 0.5 + (0.5 * (x / -z)) / (tan * asp), cy = 0.5 + (0.5 * (y / -z)) / tan, a = mbAmt;
    const off = Math.max(Math.abs(cx - 0.5), Math.abs(cy - 0.5));
    if (off > 0.55) a *= Math.max(0, 1 - (off - 0.55) / 0.5);
    if (!(a > 0.001)) return 0;
    cx = Math.max(-0.2, Math.min(1.2, cx));
    cy = Math.max(-0.2, Math.min(1.2, cy));
    u.uC.value.set(cx, cy);
    u.uAmt.value = a;
    u.uAsp.value = asp;
    u.uKeep.value = mbKeep;
    return a;
  }
  function fail(msg) {
    ok = false;
    why = msg;
    try {
      console.warn("Post: きれいな絵づくりは使えません(今までどおりに描きます): " + msg);
    } catch (e) {}
    try {
      dispose();
    } catch (e) {}
    if (typeof Post.onFail === "function") Post.onFail(msg);
  }
  function dispose() {
    for (const t of [sceneRT, aoRT, aoRT2, mbRT, mbRT2, tinyRT, wetRT, ...wetC, ...bloomD, ...bloomU]) t && t.dispose();
    for (const t of [sceneRT, tinyRT]) t && t.depthTexture && t.depthTexture.dispose();
    if (M) for (const k in M) M[k].dispose();
    sceneRT = aoRT = aoRT2 = mbRT = mbRT2 = tinyRT = wetRT = M = null;
    wetC = [];
    bloomD = [];
    bloomU = [];
    W = H = 0;
  }
  // 最初の1回: 作ってみて、描き先が使えるか・シェーダーが全部できたかを確かめる
  function selfTest() {
    const gl = R.getContext();
    if (!R.capabilities.isWebGL2) return fail("WebGL2 がありません");
    if (!R.extensions.has("EXT_color_buffer_float") && !R.extensions.has("EXT_color_buffer_half_float")) return fail("小数の描き先がありません");
    build();
    resize(8, 8);
    const cam = new T.PerspectiveCamera(60, 1, 0.3, 1400);
    cam.updateMatrixWorld();
    const info = R.info.autoReset, wet0 = wetO;
    R.info.autoReset = false;
    R.setRenderTarget(sceneRT);
    R.clear();
    const fbOk = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    mbForce = true; // 速さのぶれと、ぬれた道のシェーダーも、ここで一度作って確かめる
    wetO = { p: [0, -1, 0], n: [0, 1, 0], k: 1, t: 0 };
    try {
      if (fbOk) chain(cam);
    } finally {
      mbForce = false;
      wetO = wet0;
      if (!wetO && wetRT) dropWet();
      // 確かめるために作った描き先は、ぶれを使うまで持たない(シティデュエルでは使わない。4Kでは約30MB)
      if (mbRT && !(mbAmt > 0.001)) (mbRT.dispose(), mbRT2.dispose(), (mbRT = mbRT2 = null));
    }
    R.setRenderTarget(null);
    R.info.autoReset = info;
    if (!fbOk) return fail("描き先を作れません");
    for (const k in M) {
      const p = R.properties.get(M[k]).currentProgram;
      if (!p || !p.program || !gl.getProgramParameter(p.program, gl.LINK_STATUS)) return fail("シェーダー(" + k + ")を作れません");
    }
    if (gl.getError() !== gl.NO_ERROR) return fail("描き先でエラー");
    W = H = 0;
    ok = true;
  }
  const tmp = { v: null };
  return {
    onFail: null,
    init(renderer, THREE) {
      R = renderer;
      T = THREE;
    },
    // 使うか(設定)。使えない端末では true にしても何もしない
    set(v) {
      want = !!v;
      if (!want && ok && sceneRT) dispose(), (ok = null); // 切ったら絵の置き場を返す(次に入れたとき作り直す)
    },
    on: () => want && ok !== false,
    active: () => want && ok === true,
    failed: () => (ok === false ? why : ""),
    setTime(m, sunDir) {
      time = LOOK[m] ? m : "day";
      if (sunDir) (sunView.x = sunDir[0]), (sunView.y = sunDir[1]), (sunView.z = sunDir[2]);
    },
    look: () => LOOK,
    INV_GLSL,
    // いま「明るさの幅が広い絵」に描いている最中か(begin と end の間)
    drawing: () => inFrame,
    exposure: () => (LOOK[time] || LOOK.day).exp,
    grade: () => LOOK[time] || LOOK.day, // いまの時間帯の、仕上げの色づくり(look は、時間帯ごとの表ぜんぶ)
    debug(v) {
      if (M) M.fin.uniforms.uDbg.value = v ? 1 : 0;
    },
    // 速さのぶれ(毎コマ呼ぶ)。amt = 強さ(0 で流さない), (dx,dy,dz) = 進む向き(世界の向き), keep = これより近い物(m)は流さない
    motion(amt, dx, dy, dz, keep) {
      mbAmt = Math.max(0, Math.min(0.15, +amt || 0));
      if (mbAmt > 0) (mbDir[0] = +dx || 0), (mbDir[1] = +dy || 0), (mbDir[2] = +dz || 0), (mbKeep = Math.max(0.3, +keep || 2));
    },
    // 速さのぶれを使うレースでは、描き先を先に作っておく(初めてダッシュした瞬間に、大きな絵の置き場を作って引っかからないように)
    motionReady(v) {
      mbKeepRT = !!v;
    },
    // ぬれた道(毎コマ呼ぶ。null で切る)。o: { p: 道の上の1点(街の中の位置)、n: 道の面の向き、t: 時刻(秒)、k: ぬれ具合 0〜1、gain: ぬれたアスファルトの映り込みの強さ、out: 画面の外の色 }
    wet(o) {
      wetO = o || null;
    },
    // 街を描く先と同じ形式の、小さな描き先(city.js の Warm が、描く準備を先に済ませるのに使う)。使っていないときは null
    tiny: () => (want && ok === true ? tinyRT || (tinyRT = sceneTarget(16, 16)) : null),
    // 街を描く前に呼ぶ。true を返したら、街は「明るさの幅が広い絵」に描かれる(そのあと必ず end を呼ぶ)
    begin() {
      if (!want || ok === false || !R || inFrame) return false;
      try {
        if (ok === null) selfTest();
        if (!ok) return false;
        const s = R.getDrawingBufferSize(tmp.v || (tmp.v = new T.Vector2()));
        if (s.x < 2 || s.y < 2) return false;
        if (s.x !== W || s.y !== H) resize(s.x, s.y); // 画面の細かさの自動調整(autoRes)や窓の大きさに合わせる
        prevTM = R.toneMapping;
        R.toneMapping = T.NoToneMapping; // 色の出し方は、最後の仕上げでまとめてかける
        R.setRenderTarget(sceneRT);
        inFrame = true;
        return true;
      } catch (e) {
        R.setRenderTarget(null);
        fail(String((e && e.message) || e));
        return false;
      }
    },
    end(camera) {
      if (!inFrame) return;
      inFrame = false;
      R.toneMapping = prevTM;
      const ar = R.info.autoReset, ac = R.autoClear;
      R.info.autoReset = false; // 「性能を表示」の描く量が、街の分のまま残るように
      R.autoClear = true;
      try {
        chain(camera);
      } catch (e) {
        fail(String((e && e.message) || e));
      }
      R.setRenderTarget(null);
      R.info.autoReset = ar;
      R.autoClear = ac;
    },
    info: () => ({ on: want, ok, why, w: W, h: H, passes, time, samples: sceneRT ? sceneRT.samples : 0, motion: +mbNow.toFixed(4) }),
  };
})();
if (typeof window !== "undefined") window.Post = Post;
