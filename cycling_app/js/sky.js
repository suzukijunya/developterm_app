// 街の空(js/city.js が使う): 青空・夕焼け・夜空・低い雨雲と、本物の雲・太陽・月・星・地平線のかすみを、画面の1点ずつ計算して描く大きな丸天井。
// 雲は、立体の雲の中を光が散らばりながら進む量を、先に計算しておいた絵(assets/sky/clouds.webp。作り方は kart/tools/clouds.cpp)。
// 絵には「日の光の当たり方(昼・夕方)・空からの光・不透明さ」だけが入っていて、色はここで時間帯に合わせて付ける。
// 窓や車への映り込みを撮るときも、この空がそのまま写る。マグマのコースは js/world.js の空を使う
const Sky = (() => {
  let T = null, mesh = null, U = null, state = "none", key = "day", hdr = false;
  // z: 真上 / m: 高さ20度あたり / h: 地平線 / k: [地平線の色が消える速さ, 真上の色になる速さ, かすみのうすさ, 雲の光の段(0=昼 1=夕方)]
  // glow: 日の沈む方角の色 [色, 強さ, 上へうすれる速さ] / sun: 太陽(月)のまわりの光の色 / disc: [見かけの半径(度), まぶしさ, 上の光の色をまぜる割合]
  // cs・ca: 雲の、日の当たる所・かげの所の色 / el: 太陽の高さ(度)を光の向きと別にするとき(夕方は、地平線の近くに見せる)
  const LOOK = {
    day: { z: "#3067b4", m: "#9cc2e8", h: "#dde6ec", k: [9, 1.5, 34, 0], glow: ["#ffffff", 0, 6], sun: [0.52, 0.47, 0.38], disc: [0.42, 20, 0.35], cs: [0.88, 0.855, 0.81], ca: [0.235, 0.28, 0.345], star: 0, city: 0 },
    dusk: { z: "#3a5680", m: "#a3949c", h: "#a8908f", k: [8, 1.8, 24, 1], glow: ["#ffa94e", 0.95, 4.4], sun: [0.75, 0.36, 0.12], disc: [0.6, 12, 0.6], cs: [0.93, 0.47, 0.24], ca: [0.17, 0.165, 0.245], star: 0, city: 0, el: 3.2 },
    // 夜は、仕上げ(js/post.js)の色あいの調整で暗い所が青くつぶれるので、「画面で見える色」で決めて、逆に計算する(seen)
    night: { z: "#0c101c", m: "#151927", h: "#35333b", k: [6, 1.6, 10, 0], glow: ["#ffffff", 0, 6], sun: [0.012, 0.014, 0.02], disc: [0.5, 1.7, 0.12], cs: [0.006, 0.007, 0.01], ca: [0.0353, 0.0326, 0.0283], star: 0.8, city: 0, seen: 1, soft: 0.65 },
    rain: { z: "#1d1d21", m: "#2a292b", h: "#4a4543", k: [4, 1.6, 8, 0], glow: ["#ffffff", 0, 6], sun: [0, 0, 0], disc: [0, 0, 0], cs: [0, 0, 0], ca: [0, 0, 0], star: 0, city: 1 },
  };
  const FRAG = `
    varying vec3 vD;
    uniform sampler2D uC; uniform float uHas, uRot, uCap, uStar, uCity, uT, uSoft;
    uniform vec3 uZ, uM, uH, uFog, uSD, uSC, uCS, uCA; uniform vec4 uK, uG; uniform vec3 uDisc; uniform float uGk, uInv;
    // 画面で見える明るさを、仕上げ(フィルムの色の出し方)の前の明るさに直す(js/post.js の postInv と同じ式)
    vec3 inv(vec3 c) {
      const mat3 outI = mat3(vec3(0.643038, 0.059269, 0.005962), vec3(0.311187, 0.931436, 0.063929), vec3(0.045775, 0.009295, 0.930118));
      const mat3 inI = mat3(vec3(1.764741, -0.147028, -0.036337), vec3(-0.675778, 1.160252, -0.162436), vec3(-0.088963, -0.013224, 1.198773));
      vec3 y = clamp(outI * min(c, 0.95), 0.0, 0.985), a = 1.0 - 0.983729 * y, b = 0.0245786 - 0.432951 * y, k = -(0.000090537 + 0.238081 * y);
      return max(inI * ((sqrt(max(b * b - 4.0 * a * k, 0.0)) - b) / (2.0 * a)), 0.0) * 0.6 + clamp(c - 0.95, 0.0, 0.05) * 40.0 + max(c - 1.0, 0.0);
    }
    float h1(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    float vn(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
      return mix(mix(h1(i), h1(i + vec2(1.0, 0.0)), f.x), mix(h1(i + vec2(0.0, 1.0)), h1(i + 1.0), f.x), f.y); }
    float fb(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * vn(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= 0.5; } return s; }
    // 明るい所を、まっ白につぶさず、なだらかに 1 に近づける
    vec3 knee(vec3 c) { return mix(c, 0.62 + 0.38 * (1.0 - exp(-(c - 0.62) / 0.38)), step(0.62, c)); }
    float band(float u, float v, float b) { float s = texture2D(uC, vec2(u, (v + b) * 0.25)).r; return s * s; }
    void main() {
      vec3 d = normalize(vD); float el = max(d.y, 0.0), s = dot(d, uSD);
      vec3 col = mix(uH, uM, 1.0 - exp(-el * uK.x));
      col = mix(col, uZ, (1.0 - exp(-el * uK.y)) / (1.0 - exp(-uK.y)));
      // 日の沈む方角ほど、あたたかい色
      float az = max(dot(normalize(d.xz + 1e-5), normalize(uSD.xz)) * 0.5 + 0.5, 0.0);
      col = mix(col, uG.rgb, uG.a * az * az * sqrt(az) * exp(-el * uGk));
      // 太陽(月)のまわりの光
      float sp = max(s, 0.0), sp8 = pow(sp, 8.0);
      col += uSC * (0.22 * sp8 + 0.5 * pow(sp, 90.0) + 1.1 * pow(sp, 1200.0));
      float open = 1.0;
      if (uCap < 0.5) {
        if (uDisc.x < 1.0) {
          float w = max(fwidth(s), 1e-7), dd = smoothstep(uDisc.x - w, uDisc.x + w, s);
          if (uStar > 0.5) { // 月: うすい模様
            vec3 a = normalize(cross(uSD, vec3(0.0, 1.0, 0.0))), b = cross(a, uSD); vec2 q = vec2(dot(d, a), dot(d, b)) * 260.0;
            dd *= 0.55 + 0.45 * smoothstep(0.3, 0.62, vn(q * 1.3 + 4.0) * 0.6 + vn(q * 3.1) * 0.4);
          }
          col += mix(vec3(1.0), uSC / max(max(uSC.r, uSC.b), 1e-4), uDisc.z) * uDisc.y * dd;
        }
        if (uStar > 0.0) { // 星
          float r = d.y > 0.0 ? asin(min(d.y, 1.0)) * 46.0 : -1.0;
          if (r > 2.0) {
            float row = floor(r), n = max(4.0, floor(cos((row + 0.5) / 46.0) * 289.0)), c = (atan(d.z, d.x) / 6.2831853 + 0.5) * n; vec2 id = vec2(floor(c), row);
            float h = h1(id + 3.1); vec2 q = vec2(fract(c), fract(r)) - (0.2 + 0.6 * vec2(h1(id + 11.7), h1(id + 23.9)));
            float px = max(fwidth(r), 1e-4), b = pow(h1(id + 41.3), 7.0);
            col += vec3(0.85, 0.92, 1.0) * uStar * step(0.9, h) * (0.04 + 1.2 * b) * (1.0 - smoothstep(0.35, 1.15, length(q) / px)) * smoothstep(0.12, 0.6, d.y) * (0.8 + 0.2 * sin(uT * (2.0 + 5.0 * h) + h * 60.0));
          }
        }
      }
      if (uHas > 0.5 && d.y > 0.0) {
        // 本物の雲。u は、つなぎ目でぼけないように、変わり方のおだやかな方を使う
        float u1 = atan(d.z, d.x) / 6.2831853 + 0.5 + uRot, u2 = fract(u1 + 0.5) - 0.5, u = fwidth(u1) <= fwidth(u2) ? u1 : u2;
        float v = clamp(1.0 - pow(asin(min(d.y, 1.0)) / 1.5707963, 0.6666667), 0.001, 0.999);
        float o = band(u, v, 3.0), a = band(u, v, 2.0);
        // 夜: 街の明かりは下からまんべんなく当たるので、もくもくの陰はうすい(陰が濃いと、煙に見える)
        a = mix(a, o * 0.5, uSoft); o *= 1.0 - 0.3 * uSoft;
        col = col * (1.0 - o) + knee(band(u, v, uK.w) * uCS + a * uCA);
      }
      if (uCity > 0.5) {
        // 雨雲: 低くたれこめた雲の底。街の明かりを受けて、うすい所は明るく、厚い所は暗い
        vec2 p = d.xz / (el + 0.15) * 0.62 + vec2(uT * 0.004, uT * 0.0015), w = vec2(fb(p * 0.8 + 3.0), fb(p * 0.8 + 19.0)) - 0.5;
        float a = fb(p + w * 1.5), b = fb(p * 2.7 + w * 2.6 + 5.0), m = a * 0.68 + b * 0.32;
        col *= 0.62 + 1.05 * smoothstep(0.26, 0.72, m); col += vec3(0.010, 0.0078, 0.0062) * smoothstep(0.5, 0.78, m) * exp(-el * 2.0);
      }
      // 地平線のかすみ。遠くの街が消えていく色(霧の色)に、つなげる
      col = mix(col, uFog, d.y > 0.0 ? exp(-el * uK.z) * 0.94 : 1.0);
      col += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) * 0.0024 * (0.05 + sqrt(max(col, 0.0)));
      col = max(col, 0.0);
      if (uInv > 0.0) {
        // 仕上げ(js/post.js)を通すとき: 街と同じ「仕上げの前の明るさ」で描く。こうすると、建物と空の境目の点(両方の色が混ざる)も、正しい明るさになる
        // (前は、空だけ画面の色のまま描いていて、境目に細い光の線が出ていた)。
        // 白い雲や太陽は明るすぎて、そのままだと境目がギザギザになるので、1.2 をこえた分をちぢめて描く(post.js の skyOut が、空の点だけ元へ戻す)
        col = inv(col); float m = max(col.r, max(col.g, col.b));
        if (m > 1.2) col *= (1.2 + (m - 1.2) * 0.12) / m;
        col /= uInv;
      }
      gl_FragColor = vec4(col, 1.0);
      #include <encodings_fragment>
    }`;
  const lin = (h) => new T.Color(h).convertSRGBToLinear();
  function init(THREE) {
    if (mesh) return mesh;
    T = THREE;
    const V = () => ({ value: new T.Vector3() });
    U = { uC: { value: null }, uHas: { value: 0 }, uRot: { value: 0 }, uCap: { value: 0 }, uStar: { value: 0 }, uCity: { value: 0 }, uSoft: { value: 0 }, uT: { value: 0 }, uGk: { value: 4 }, uInv: { value: 0 }, uZ: V(), uM: V(), uH: V(), uFog: V(), uSD: V(), uSC: V(), uCS: V(), uCA: V(), uK: { value: new T.Vector4() }, uG: { value: new T.Vector4() }, uDisc: { value: new T.Vector3(2, 0, 0) } };
    const m = new T.ShaderMaterial({
      uniforms: U,
      // カメラの位置によらず、いつも遠く(奥行きのいちばん奥)に見える
      vertexShader: "varying vec3 vD;\nvoid main() { vD = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }",
      fragmentShader: FRAG,
      side: T.BackSide, depthWrite: false, fog: false, toneMapped: false,
      extensions: { derivatives: true },
    });
    mesh = new T.Mesh(new T.SphereGeometry(100, 48, 32), m);
    mesh.name = "sky";
    mesh.onBeforeRender = () => {
      hdr = !U.uCap.value && typeof Post !== "undefined" && Post.drawing();
      (U.uInv.value = hdr ? Post.exposure() : 0), (m.uniformsNeedUpdate = true);
    };
    (mesh.frustumCulled = false), (mesh.renderOrder = 900); // ほかの物のあとに描く(隠れている所は、計算しなくてすむ)
    return mesh;
  }
  // 雲の絵を読む(1回だけ)。大きな絵なので、走り出す前の待ち時間に GPU へ送っておく
  function load(renderer) {
    if (state !== "none") return;
    state = "wait";
    const small = innerWidth < 900 || renderer.capabilities.maxTextureSize < 8192;
    const url = "assets/sky/clouds" + (small ? "_s" : "") + ".webp";
    const viaImg = () => new Promise((ok, ng) => { const im = new Image(); (im.onload = () => ok(im)), (im.onerror = ng), (im.src = url); });
    (typeof createImageBitmap === "function" ? fetch(url).then((r) => (r.ok ? r.blob() : Promise.reject(r.status))).then((b) => createImageBitmap(b)).catch(viaImg) : viaImg())
      .then((im) => {
        const t = new T.Texture(im);
        t.format = renderer.capabilities.isWebGL2 ? T.RedFormat : T.LuminanceFormat;
        (t.flipY = false), (t.wrapS = T.RepeatWrapping), (t.wrapT = T.ClampToEdgeWrapping);
        (t.magFilter = T.LinearFilter), (t.minFilter = T.LinearMipmapLinearFilter), (t.generateMipmaps = true);
        t.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
        t.needsUpdate = true;
        renderer.initTexture(t);
        if (im.close) im.close(); // 送り終わったら、もとの絵は捨てる
        U.uC.value = t;
        U.uHas.value = LOOK[key] && key !== "rain" ? 1 : 0;
        state = "ok";
      })
      .catch(() => (state = "fail")); // 読めなくても、雲のない空で走れる
  }
  // 映画のフィルムに近い色の出し方(js/post.js・three.js と同じ式)。霧の中に消えた遠くの街と、地平線のかすみを、同じ色にするため
  function film(c, e) {
    const f = (v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
    const [r, g, b] = [c.r, c.g, c.b].map((v) => (v * e) / 0.6), A = f(0.59719 * r + 0.35458 * g + 0.04823 * b), B = f(0.076 * r + 0.90834 * g + 0.01566 * b), C = f(0.0284 * r + 0.13383 * g + 0.83777 * b);
    return [1.60475 * A - 0.53108 * B - 0.07367 * C, -0.10208 * A + 1.10813 * B - 0.00605 * C, -0.00327 * A - 0.07276 * B + 1.07602 * C].map((v) => Math.min(1, Math.max(0, v)));
  }
  // 仕上げの色あいの調整(js/post.js の FINAL_FRAG の後半)を逆に計算する: 画面で c に見えるには、いくつの色を描けばよいか
  function ungrade(c, g) {
    const o = [c.r, c.g, c.b].map((v) => (v - 0.18) / g.con + 0.18), l = 0.2126 * o[0] + 0.7152 * o[1] + 0.0722 * o[2];
    const q = o.map((v, i) => Math.max(0, (l + (v - l) / g.sat - g.lift[i]) / (g.gain[i] - g.lift[i])));
    return { r: q[0], g: q[1], b: q[2] };
  }
  // 時間帯を変える。k: day / dusk / night / rain、c: js/city.js の TIMES の1つ、e: 仕上げの明るさ、g: 仕上げの色あい(無いときは、仕上げなし)
  function time(k, c, e, g) {
    if (!mesh) return;
    key = LOOK[k] ? k : "day";
    const L = LOOK[key], col = (u, h) => { const q = L.seen && g ? ungrade(lin(h), g) : lin(h); u.value.set(q.r, q.g, q.b); };
    col(U.uZ, L.z), col(U.uM, L.m), col(U.uH, L.h);
    U.uK.value.set(...L.k);
    const w = lin(L.glow[0]);
    U.uG.value.set(w.r, w.g, w.b, L.glow[1]), (U.uGk.value = L.glow[2]);
    const s = U.uSD.value.set(...c.sun[2]).normalize();
    if (L.el != null) {
      const a = Math.atan2(s.z, s.x), q = (L.el * Math.PI) / 180;
      s.set(Math.cos(a) * Math.cos(q), Math.sin(q), Math.sin(a) * Math.cos(q));
    }
    U.uSC.value.set(...L.sun), U.uCS.value.set(...L.cs), U.uCA.value.set(...L.ca);
    U.uDisc.value.set(L.disc[1] ? Math.cos((L.disc[0] * Math.PI) / 180) : 2, L.disc[1], L.disc[2]);
    (U.uStar.value = L.star), (U.uCity.value = L.city), (U.uSoft.value = L.soft || 0), (U.uHas.value = U.uC.value && key !== "rain" ? 1 : 0);
    // 地平線は、遠くの街が溶けていく色(js/city.js の Air)と同じに
    const q = c.air && (g ? film({ r: c.air[5][0], g: c.air[5][1], b: c.air[5][2] }, e) : lin(c.air[2]).toArray());
    U.uFog.value.set(...(q || film(lin(c.fog), e)));
  }
  return {
    init,
    load,
    time,
    show: (v) => mesh && (mesh.visible = v),
    // 映り込みを撮る間だけ 1: 太陽の丸と星は写さない(光が二重になる・ちらつく)
    cap: (v) => U && ((U.uCap.value = v), (mesh.material.uniformsNeedUpdate = true)),
    // t: 秒。雲は、ごくゆっくり流れる
    tick: (t) => U && ((U.uT.value = t % 3600), (U.uRot.value = (t * 0.00006) % 1)),
    waiting: () => state === "wait",
    state: () => state,
    // いま描いた空が、「仕上げの前の明るさ」か(js/post.js の仕上げが、空の点の扱いを決める)
    hdr: () => !!mesh && mesh.visible && hdr,
  };
})();
