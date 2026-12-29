// 雨の夜(本物の街): 空から落ちる雨つぶと、道に当たったしぶき、ぬれた道の面(js/post.js の wet へ渡す)。
// 雨つぶの場所は GPU が計算する(1つぶずつの番号と時刻から決まる)。カメラのまわりの箱の中だけに降らせ、箱から出たつぶは反対側へ回す。
// 明るさは、近くの街灯(js/city.js の uLampW)に照らされた分。光のない所では、うっすら見えるだけ
const Wet = (() => {
  let T = null, root = null, U = null, t = 0, last = null, sl = 0, y0 = null, cov = 0;
  const vel = [0, 0, 0];
  const LAMPS = 15; // js/city.js の NLW + 1
  const HEAD = `
    uniform vec4 uT; uniform vec3 uFw, uVel, uAmb; uniform vec4 uBox; uniform vec2 uRes; uniform vec4 uLampW[${LAMPS}]; uniform vec3 uPp, uPn;
    varying vec2 q; varying vec3 vc;
    float h11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
    vec2 h22(vec2 p){ vec3 a = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); a += dot(a, a.yzx + 33.33); return fract((a.xx + a.yz) * a.zy); }
    // この点に届く街灯の光(向こうから照らされた雨つぶは、よく光る)
    vec3 lampAt(vec3 p){
      vec3 s = vec3(0.0); vec3 rd = normalize(p - cameraPosition);
      for (int i = 0; i < ${LAMPS - 1}; i++) {
        vec3 d = uLampW[i].xyz - p; float d2 = dot(d, d);
        if (d2 > 700.0) continue;
        d *= inversesqrt(d2 + 1e-3);
        s += (uLampW[i].w < 0.0 ? vec3(0.88, 0.95, 1.0) : vec3(1.0, 0.9, 0.74)) * abs(uLampW[i].w) * smoothstep(-0.05, 0.5, d.y) / (1.0 + d2 / 14.0) * (1.0 - d2 / 700.0) * (1.0 + 1.6 * max(dot(d, rd), 0.0));
      }
      return s * uLampW[${LAMPS - 1}].x;
    }
  `;
  const RAIN_V = HEAD + `
    void main(){
      float id = float(gl_InstanceID);
      vec4 h = vec4(h22(vec2(id, 3.1 + uBox.w)), h22(vec2(id, 71.7 + uBox.w)));
      vec3 v = vec3(1.1 + 0.5 * (h.w - 0.5), -8.6 - 2.2 * h.w, 0.55 + 0.5 * (h.z - 0.5)), B = uBox.xyz, ctr = cameraPosition + uFw * B.z * 0.3;
      vec3 p = h.xyz * B + v * uT.x; p = ctr + mod(p - ctr + B * 0.5, B) - B * 0.5;
      vec3 e = p - (v - uVel) * uT.y; // 目に見える長さ(シャッターが開いている間に動く分)
      vec4 A = projectionMatrix * viewMatrix * vec4(p, 1.0), Z = projectionMatrix * viewMatrix * vec4(e, 1.0);
      q = position.xy;
      vc = vec3(0.0);
      float gy = uPp.y - (uPn.x * (p.x - uPp.x) + uPn.z * (p.z - uPp.z)) / uPn.y;
      if (A.w < 0.35 || Z.w < 0.35 || p.y < gy) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      vec2 d = (Z.xy / Z.w - A.xy / A.w) * uRes; float l = length(d); vec2 nn = l > 1e-3 ? vec2(-d.y, d.x) / l : vec2(1.0, 0.0);
      vec4 o = q.y < 0.5 ? A : Z; float w = 0.0022 * uRes.y / o.w, w2 = max(w, 0.62);
      o.xy += nn * w2 * q.x / uRes * 2.0 * o.w; gl_Position = o;
      float ds = distance(p, cameraPosition), fd = smoothstep(0.35, 1.8, A.w) * smoothstep(B.z * 0.72, B.z * 0.35, ds) * (uT.w > 0.0 ? smoothstep(uT.w - 1.5, uT.w + 1.5, ds) : 1.0); // uT.w: 高架の下などで、雨がかからない所がどこまで続くか(m)
      vc = (uAmb + lampAt(p) * 0.8) * uT.z * fd * (w / w2) * clamp(46.0 / max(l, 46.0), 0.35, 1.0);
    }`;
  // uSoft: きれいな描き方(js/post.js)を使わないとき 1。画面の色に直したあとで足されるので、重なる霧が白く光りすぎる → 足す量をおさえる
  const FRAG = (body, tail = "") => `uniform float uSoft; varying vec2 q; varying vec3 vc; void main(){ float a; ${body} vec3 c = vc * a; ${tail} gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <encodings_fragment>
    }`;
  const RAIN_F = FRAG("a = max(1.0 - q.x * q.x, 0.0) * smoothstep(0.0, 0.25, q.y) * smoothstep(1.0, 0.6, q.y);");
  // しぶき: 道に当たった所の、広がる輪と、まん中から はね上がる水
  const SPL_V = HEAD + `
    void main(){
      float id = float(gl_InstanceID), per = 0.20 + 0.12 * h11(id * 1.7 + 5.0), tt = uT.x / per + h11(id + 9.0) * 7.0, n = floor(tt), f = tt - n;
      vec2 h = h22(vec2(id, n * 1.37)), h2 = h22(vec2(id + 77.0, n));
      float R = uBox.x * sqrt(h.x) + 0.7, a = (h.y - 0.5) * 2.4; vec2 fw = normalize(uFw.xz), p = cameraPosition.xz + vec2(fw.x * cos(a) - fw.y * sin(a), fw.x * sin(a) + fw.y * cos(a)) * R;
      vec3 w = vec3(p.x, uPp.y - (uPn.x * (p.x - uPp.x) + uPn.z * (p.y - uPp.z)) / uPn.y + 0.012, p.y);
      q = position.xy; float s = (0.022 + 0.040 * h2.y) * (0.35 + 0.9 * f);
      vec3 rt = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
      vc = (uAmb * 1.3 + lampAt(w) * 0.42) * (1.0 - f) * uT.z * smoothstep(uBox.x, uBox.x * 0.6, R) * (uT.w > 0.0 ? smoothstep(uT.w - 1.5, uT.w + 1.5, R) : 1.0);
      gl_Position = projectionMatrix * viewMatrix * vec4(w + rt * q.x * s + vec3(0.0, 1.0, 0.0) * q.y * s * 1.4, 1.0);
      gl_Position.z -= 3e-5 * gl_Position.w;
    }`;
  const SPL_F = FRAG("float r = length(vec2(q.x, (q.y - 0.17) * 3.4)); a = smoothstep(0.30, 0.0, abs(r - 0.68)) * 0.42 + exp(-16.0 * q.x * q.x) * smoothstep(1.0, 0.05, q.y) * smoothstep(0.0, 0.14, q.y) * 0.6;");
  // タイヤがはね上げる水: 後ろのタイヤから、後ろの上へ流れる細かい霧(前のタイヤからは少しだけ)。uBk: 8人の足もとの場所と強さ、uBd: 進む向きと速さ
  const SPR_V = HEAD + `
    uniform vec4 uBk[8]; uniform vec4 uBd[8];
    void main(){
      int id = gl_InstanceID, b = id - (id / 8) * 8, j = id / 8;
      vec4 B = uBk[b], D = uBd[b];
      float fi = float(id), u = uT.x * (1.7 + 0.9 * h11(fi * 3.7)) + h11(fi + 0.5) * 7.0, n = floor(u), s = u - n;
      vec4 g = vec4(h22(vec2(fi + 13.0, n)), h22(vec2(fi + 57.0, n)));
      q = vec2(position.x, position.y * 2.0 - 1.0); vc = vec3(0.0);
      if (B.w < 0.02) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      float fr = j - (j / 4) * 4 == 0 ? 1.0 : 0.0, up = 0.04 + mix(0.66, 0.2, fr) * pow(s, 0.75) * (1.0 - 0.45 * s) * (0.35 + 0.85 * g.x) * B.w;
      vec3 f = vec3(D.x, 0.0, D.y), r = vec3(-D.y, 0.0, D.x), p = B.xyz - f * (mix(0.46, -0.44, fr) + D.z * mix(0.06, 0.03, fr) * s) + r * (g.y - 0.5) * (0.05 + 0.5 * s) + vec3(0.0, up, 0.0);
      float z = (0.028 + 0.17 * s) * (0.6 + 0.8 * g.z), a = B.w * pow(1.0 - s, 1.4) * smoothstep(0.0, 0.1, s);
      vec3 rt = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), ut = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
      vc = (uAmb * 1.5 + lampAt(p) * 0.9) * a * 0.8 * smoothstep(0.6, 2.0, distance(p, cameraPosition));
      gl_Position = projectionMatrix * viewMatrix * vec4(p + (rt * q.x + ut * q.y) * z, 1.0);
    }`;
  const SPR_F = FRAG("a = max(0.0, exp(-3.4 * dot(q, q)) - 0.034);", "c = mix(c, c * c * 0.45, uSoft);");
  function init(three, scene, lamp) {
    T = three;
    U = { uT: { value: new T.Vector4(0, 1 / 36, 1, 0) }, uSoft: { value: 0 }, uFw: { value: new T.Vector3(1, 0, 0) }, uVel: { value: new T.Vector3() }, uAmb: { value: new T.Vector3(0.085, 0.088, 0.1) }, uRes: { value: new T.Vector2(1280, 720) }, uLampW: { value: lamp }, uPp: { value: new T.Vector3() }, uPn: { value: new T.Vector3(0, 1, 0) } };
    for (const k of ["uBk", "uBd"]) U[k] = { value: Array.from({ length: 8 }, () => new T.Vector4()) };
    root = new T.Group();
    const quad = new T.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0], 3);
    const add = (n, vs, fs, box, order) => {
      const g = new T.InstancedBufferGeometry();
      g.setAttribute("position", quad), g.setIndex([0, 1, 2, 2, 1, 3]), (g.instanceCount = n);
      const m = new T.Mesh(g, new T.ShaderMaterial({ vertexShader: vs, fragmentShader: fs, uniforms: { ...U, uBox: { value: new T.Vector4(...box) } }, transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, fog: false }));
      (m.frustumCulled = false), (m.renderOrder = order), root.add(m);
    };
    add(5200, RAIN_V, RAIN_F, [22, 13, 26, 1], 60);
    add(9000, RAIN_V, RAIN_F, [58, 24, 66, 2], 59);
    add(900, SPL_V, SPL_F, [22, 0, 0, 0], 58);
    add(8 * 30, SPR_V, SPR_F, [0, 0, 0, 0], 57);
    root.visible = false;
    scene.add(root);
  }
  // 毎コマ。c: { real 秒, cam, p 自分の道の上の場所 {x,y,z,tx,tz}, H 地面の高さ(x,z), res [幅,高さ], cover 高架の下などで雨がかからない所が、カメラから先へ何m 続くか(0 = かかる), hold 止まっている間, bikes 8人の [足もとの x, y, z, 地面からの高さ, 向き x, z, 速さ](無ければ null) }
  function frame(c) {
    if (!root) return;
    root.visible = true;
    const real = c.real, e = c.cam.matrixWorld.elements, dt = c.hold ? 0 : Math.min(0.1, real);
    t = (t + dt) % 3600;
    if (last && real > 1e-4) {
      const q = 1 - Math.exp(-real * 10);
      for (let i = 0; i < 3; i++) { const v = (e[12 + i] - last[i]) / real; vel[i] += ((Math.abs(v) < 60 && !c.hold ? v : 0) - vel[i]) * q; }
    }
    last = [e[12], e[13], e[14]];
    // 道の面: 自分のいる所の高さと、前後 8m のかたむき
    const p = c.p, D = 8, s = (c.H(p.x + p.tx * D, p.z + p.tz * D) - c.H(p.x - p.tx * D, p.z - p.tz * D)) / (2 * D), q = y0 == null ? 1 : 1 - Math.exp(-real * 4);
    sl += (Math.max(-0.2, Math.min(0.2, s)) - sl) * q;
    y0 = p.y;
    const m = Math.hypot(1, sl), n = [(-p.tx * sl) / m, 1 / m, (-p.tz * sl) / m];
    cov += ((c.cover || 0) - cov) * (1 - Math.exp(-real * 9));
    if (cov < 0.3) cov = c.cover ? 0.3 : 0;
    U.uSoft.value = c.soft ? 1 : 0;
    U.uT.value.set(t, 1 / 36, c.soft ? 0.5 : 1, cov), U.uFw.value.set(-e[8], -e[9], -e[10]), U.uVel.value.fromArray(vel), U.uRes.value.set(c.res[0], c.res[1]), U.uPp.value.set(p.x, y0, p.z), U.uPn.value.fromArray(n);
    for (let i = 0; i < 8; i++) {
      const b = c.bikes, o = i * 7, w = U.uBk.value[i];
      if (!b) { w.w = 0; continue; }
      const on = b[o + 3] < 0.12 ? Math.max(0, Math.min(1, (b[o + 6] - 5) / 13)) : 0; // 速いほど多く。とんでいる間は上がらない
      w.set(b[o], b[o + 1], b[o + 2], w.w + (on - w.w) * (1 - Math.exp(-dt * 12)));
      U.uBd.value[i].set(b[o + 4], b[o + 5], b[o + 6], 0);
    }
    if (typeof Post !== "undefined" && Post.wet) Post.wet({ p: [p.x, y0, p.z], n, t, k: 1, gain: 0.86, out: [0.040, 0.039, 0.043], lamp: U.uLampW.value, streak: 1, cover: cov });
  }
  function off() {
    if (root) root.visible = false;
    (last = null), (y0 = null);
    if (typeof Post !== "undefined" && Post.wet) Post.wet(null);
  }
  return { init, frame, off, on: () => !!(root && root.visible), root: () => root, U: () => U };
})();
if (typeof window !== "undefined") window.Wet = Wet;
