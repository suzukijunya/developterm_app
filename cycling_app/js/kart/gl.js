// チャリカート: WebGL2 の小さな道具(プログラム・絵・行列)
(() => {
  "use strict";
  const KT = (window.KT = window.KT || {});
  const G = (KT.gl = {});
  G.program = (gl, vs, fs, name) => {
    const mk = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; };
    const p = gl.createProgram(), v = mk(gl.VERTEX_SHADER, vs), f = mk(gl.FRAGMENT_SHADER, fs);
    gl.attachShader(p, v), gl.attachShader(p, f), gl.linkProgram(p);
    return { p, v, f, name, vs, fs, u: {}, ready: false };
  };
  // できあがりを確かめて、uniform の場所を引いておく
  G.finish = (gl, o, samplers) => {
    if (o.ready) return o;
    if (!gl.getProgramParameter(o.p, gl.LINK_STATUS)) {
      const log = (gl.getShaderInfoLog(o.v) || "") + (gl.getShaderInfoLog(o.f) || "") + (gl.getProgramInfoLog(o.p) || "");
      throw new Error("GLSL " + o.name + ": " + log);
    }
    const n = gl.getProgramParameter(o.p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(o.p, i); if (a) { const k = a.name.replace(/\[0\]$/, ""); o.u[k] = gl.getUniformLocation(o.p, a.name); } }
    gl.useProgram(o.p);
    const b = gl.getUniformBlockIndex(o.p, "Frame");
    if (b !== gl.INVALID_INDEX) gl.uniformBlockBinding(o.p, b, 0);
    for (const k in samplers) if (o.u[k]) gl.uniform1i(o.u[k], samplers[k]);
    gl.deleteShader(o.v), gl.deleteShader(o.f), (o.vs = o.fs = null), (o.ready = true);
    return o;
  };
  G.tex = (gl, target, w, h, d, ifmt, filt, wrap, levels = 1) => {
    const t = gl.createTexture();
    gl.bindTexture(target, t);
    if (target === gl.TEXTURE_2D || target === gl.TEXTURE_CUBE_MAP) gl.texStorage2D(target, levels, ifmt, w, h); else gl.texStorage3D(target, levels, ifmt, w, h, d);
    const mn = filt === gl.NEAREST ? gl.NEAREST : levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR;
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, mn), gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, filt);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(target, k, wrap);
    return t;
  };
  G.fbo = (gl, tex, depth) => {
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    if (tex) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (depth) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
    return f;
  };
  // ---- 行列(列ごと) ----
  const M = (KT.mat = {});
  M.persp = (o, fy, as, n, f) => { const t = 1 / Math.tan(fy / 2); o.fill(0), (o[0] = t / as), (o[5] = t), (o[10] = (f + n) / (n - f)), (o[11] = -1), (o[14] = (2 * f * n) / (n - f)); return o; };
  M.view = (o, e, r, u, f) => { // r 右 / u 上 / f 前
    o[0] = r[0], o[4] = r[1], o[8] = r[2], o[1] = u[0], o[5] = u[1], o[9] = u[2], o[2] = -f[0], o[6] = -f[1], o[10] = -f[2], o[3] = o[7] = o[11] = 0, o[15] = 1;
    o[12] = -(r[0] * e[0] + r[1] * e[1] + r[2] * e[2]), o[13] = -(u[0] * e[0] + u[1] * e[1] + u[2] * e[2]), o[14] = f[0] * e[0] + f[1] * e[1] + f[2] * e[2];
    return o;
  };
  M.mul = (o, a, b) => { for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; };
  M.reflect = (o, p) => { const [a, b, c, d] = p; o.set([1 - 2 * a * a, -2 * a * b, -2 * a * c, 0, -2 * a * b, 1 - 2 * b * b, -2 * b * c, 0, -2 * a * c, -2 * b * c, 1 - 2 * c * c, 0, -2 * a * d, -2 * b * d, -2 * c * d, 1]); return o; };
  M.inv = (o, m) => {
    const a = m, b = new Float64Array(16);
    b[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15] + a[9] * a[7] * a[14] + a[13] * a[6] * a[11] - a[13] * a[7] * a[10];
    b[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15] - a[8] * a[7] * a[14] - a[12] * a[6] * a[11] + a[12] * a[7] * a[10];
    b[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15] + a[8] * a[7] * a[13] + a[12] * a[5] * a[11] - a[12] * a[7] * a[9];
    b[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14] - a[8] * a[6] * a[13] - a[12] * a[5] * a[10] + a[12] * a[6] * a[9];
    b[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15] - a[9] * a[3] * a[14] - a[13] * a[2] * a[11] + a[13] * a[3] * a[10];
    b[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15] + a[8] * a[3] * a[14] + a[12] * a[2] * a[11] - a[12] * a[3] * a[10];
    b[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15] - a[8] * a[3] * a[13] - a[12] * a[1] * a[11] + a[12] * a[3] * a[9];
    b[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14] + a[8] * a[2] * a[13] + a[12] * a[1] * a[10] - a[12] * a[2] * a[9];
    b[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15] + a[5] * a[3] * a[14] + a[13] * a[2] * a[7] - a[13] * a[3] * a[6];
    b[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15] - a[4] * a[3] * a[14] - a[12] * a[2] * a[7] + a[12] * a[3] * a[6];
    b[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15] + a[4] * a[3] * a[13] + a[12] * a[1] * a[7] - a[12] * a[3] * a[5];
    b[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14] - a[4] * a[2] * a[13] - a[12] * a[1] * a[6] + a[12] * a[2] * a[5];
    b[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11] - a[5] * a[3] * a[10] - a[9] * a[2] * a[7] + a[9] * a[3] * a[6];
    b[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11] + a[4] * a[3] * a[10] + a[8] * a[2] * a[7] - a[8] * a[3] * a[6];
    b[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11] - a[4] * a[3] * a[9] - a[8] * a[1] * a[7] + a[8] * a[3] * a[5];
    b[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10] + a[4] * a[2] * a[9] + a[8] * a[1] * a[6] - a[8] * a[2] * a[5];
    const d = 1 / (a[0] * b[0] + a[1] * b[4] + a[2] * b[8] + a[3] * b[12]);
    for (let i = 0; i < 16; i++) o[i] = b[i] * d;
    return o;
  };
  // 見える範囲の6つの面
  M.planes = (o, m) => { for (let i = 0; i < 6; i++) { const s = i & 1 ? -1 : 1, k = i >> 1; let a = m[3] + s * m[k], b = m[7] + s * m[4 + k], c = m[11] + s * m[8 + k], d = m[15] + s * m[12 + k]; const l = 1 / Math.hypot(a, b, c); o[i * 4] = a * l, o[i * 4 + 1] = b * l, o[i * 4 + 2] = c * l, o[i * 4 + 3] = d * l; } return o; };
  // 数 → 半分の精度の小数
  const fb = new Float32Array(1), ib = new Uint32Array(fb.buffer);
  G.half = (v) => { fb[0] = v; const x = ib[0], s = (x >> 16) & 0x8000, e = ((x >> 23) & 255) - 112; if (e <= 0) return s; if (e > 30) return s | 0x7bff; return s | (e << 10) | ((x >> 13) & 1023); };
})();
