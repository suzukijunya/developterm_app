// チャリカート: 描き手。1コマの流れ: 霧 → 路面に映る世界 → 本番(4倍のなめらかさ) → ガラス・雨 → にじみ・仕上げ
(() => {
  "use strict";
  const KT = (window.KT = window.KT || {});
  const G = KT.gl, M = KT.mat;
  // 絵の置き場所(テクスチャの番号)
  const TU = { uA: 0, uB: 1, uSign: 2, uLM: 3, uLMD: 4, uG0: 5, uG1: 6, uR0: 7, uR1: 8, uR2: 9, uProbe: 10, uPIdx: 11, uFog: 12, uRip: 13, uOcc: 14, uT: 15 };
  const GRID = { x: -178, y: -7.5, z: -190, dx: 3, dy: 2, nx: 122, ny: 12, nz: 124 };
  const FOGN = 64, FW = 160, FH = 90, TEXN = 16;
  const NB = 8, NL = 14, U = { vp: 0, mir: 16, eye: 32, plane: 36, res: 40, misc: 44, cx: 48, cy: 52, cz: 56, fog: 60, bike: 64, bikeH: 96, lp: 128, lc: 184, ld: 240, n: 296 };
  const loadImg = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(url + " " + r.status); return createImageBitmap(await r.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" }); };

  class Renderer {
    constructor(canvas, core, opt = {}) {
      const gl = (this.gl = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: "high-performance", preserveDrawingBuffer: !!opt.keep }));
      if (!gl) throw new Error("WebGL2 が使えません");
      if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) throw new Error("この機械の画面では、明るさの計算ができません");
      gl.getExtension("OES_texture_float_linear");
      this.aniso = gl.getExtension("EXT_texture_filter_anisotropic");
      this.multi = gl.getExtension("WEBGL_multi_draw");
      this.canvas = canvas, this.core = core, this.opt = opt, this.base = opt.base || "assets/kart/", this.ver = opt.ver || "";
      this.F = new Float32Array(U.n), this.time = 0, this.scale = opt.scale || 1, this.samples = Math.min(opt.samples ?? 4, gl.getParameter(gl.MAX_SAMPLES));
      this.prevVP = new Float32Array(16), this.VP = new Float32Array(16), this.first = true, this.layers = [];
      this.ubo = gl.createBuffer();
      gl.bindBuffer(gl.UNIFORM_BUFFER, this.ubo), gl.bufferData(gl.UNIFORM_BUFFER, U.n * 4, gl.DYNAMIC_DRAW), gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.ubo);
      this.empty = gl.createVertexArray();
    }
    bind(name, tex, target) { const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + TU[name]), gl.bindTexture(target || gl.TEXTURE_2D, tex); }
    // ---- 読みこみ ----
    async load(progress = () => {}) {
      const gl = this.gl, S = KT.glsl, x = this.core.x;
      const imgs = Promise.all(["signs", "lm", "lmdir", "sh0", "sh1"].map((n) => loadImg(this.base + n + ".webp" + this.ver)));
      this.makeProbes();
      const np = this.probes.length, o = { nprobe: np };
      this.P = {};
      const add = (k, v, f) => (this.P[k] = G.program(gl, v, f, k));
      add("world", S.WORLD_VS(GRID), S.WORLD_FS(GRID, o)), add("lite", S.WORLD_VS(GRID), S.WORLD_FS(GRID, { ...o, lite: true })), add("glass", S.WORLD_VS(GRID), S.GLASS_FS(GRID, o));
      add("sky", S.SKY_VS, S.SKY_FS(false)), add("skyL", S.SKY_VS, S.SKY_FS(true)), add("fog", S.FULL_VS, S.FOG_FS(GRID)), add("blur", S.FULL_VS, S.BLUR_FS), add("down", S.FULL_VS, S.DOWN_FS), add("up", S.FULL_VS, S.UP_FS);
      add("post", S.FULL_VS, S.POST_FS), add("expo", S.FULL_VS, S.EXPO_FS), add("decode", S.FULL_VS, S.DECODE_FS), add("octa", S.FULL_VS, S.OCTA_FS), add("top", S.TOP_VS, S.TOP_FS), add("rain", S.RAIN_VS(GRID), S.RAIN_FS), add("spl", S.SPL_VS(GRID), S.SPL_FS);
      for (const l of this.layers) l.compile?.(np);
      progress(0.05, "街を組み立てています");
      this.world();
      progress(0.2, "材質の絵を作っています");
      await this.textures((f) => progress(0.2 + f * 0.35, "材質の絵を作っています"));
      const [sg, lm, ld, s0, s1] = await imgs;
      progress(0.6, "光の地図を読みこんでいます");
      this.images(sg, lm, ld, s0, s1);
      for (const k in this.P) G.finish(gl, this.P[k], { ...TU, uBl: 0, uDp: 1, uEx: 2 });
      for (const k of ["world", "lite", "glass"]) {
        const p = this.P[k];
        gl.useProgram(p.p);
        if (p.u.uTM) gl.uniform1fv(p.u.uTM, Float32Array.from({ length: TEXN }, (_, i) => x.kt_texm(i)));
        gl.uniform2f(p.u.uLMS, x.kt_num(100), x.kt_num(101)), gl.uniform2f(p.u.uSGN, 4096, 3840);
        if (p.u.uPP) gl.uniform4fv(p.u.uPP, this.pPP), gl.uniform4fv(p.u.uPD, this.pPD);
      }
      await Promise.all(this.layers.map((l) => l.ready));
      for (const l of this.layers) l.finish?.(TU, this.pPP, this.pPD);
      progress(0.7, "雨の入る所を調べています");
      this.top();
      this.resize();
      await this.capture((f) => progress(0.72 + f * 0.26, "まわりの映り込みを作っています"));
      progress(1, "");
    }
    world() {
      const gl = this.gl, x = this.core.x, mem = () => x.memory.buffer;
      const nv = x.kt_num(0), ni = x.kt_num(1), nc = x.kt_num(2);
      this.vao = gl.createVertexArray(), gl.bindVertexArray(this.vao);
      const vb = gl.createBuffer(), ib = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vb), gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(mem(), x.kt_ptr(0), nv * 28), gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib), gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(mem(), x.kt_ptr(1), ni), gl.STATIC_DRAW);
      const a = (i, n, t, nm, o) => (gl.enableVertexAttribArray(i), gl.vertexAttribPointer(i, n, t, nm, 28, o));
      a(0, 3, gl.FLOAT, false, 0), a(1, 3, gl.BYTE, true, 12), a(3, 2, gl.SHORT, false, 16), a(4, 2, gl.UNSIGNED_SHORT, false, 20), a(5, 4, gl.UNSIGNED_BYTE, true, 24);
      gl.enableVertexAttribArray(2), gl.vertexAttribIPointer(2, 1, gl.UNSIGNED_BYTE, 28, 15);
      gl.bindVertexArray(null);
      const f = new Float32Array(mem(), x.kt_ptr(2), nc * 9), i32 = new Int32Array(mem(), x.kt_ptr(2), nc * 9);
      this.chunks = Array.from({ length: nc }, (_, i) => ({ lo: [f[i * 9], f[i * 9 + 1], f[i * 9 + 2]], hi: [f[i * 9 + 3], f[i * 9 + 4], f[i * 9 + 5]], first: i32[i * 9 + 6], count: i32[i * 9 + 7], kind: i32[i * 9 + 8], d: 0 }));
      this.offs = new Int32Array(nc), this.cnts = new Int32Array(nc);
    }
    async textures(progress) {
      const gl = this.gl, N = this.opt.texSize || 1024, lv = Math.log2(N) + 1, x = this.core.x;
      const mk = (f) => { const t = G.tex(gl, gl.TEXTURE_2D_ARRAY, N, N, TEXN, f, gl.LINEAR, gl.REPEAT, lv); if (this.aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(16, gl.getParameter(this.aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT))); return t; };
      this.tA = mk(gl.SRGB8_ALPHA8), this.tB = mk(gl.RGBA8);
      let done = 0;
      const put = (i, a, b) => { gl.activeTexture(gl.TEXTURE15), gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tA), gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, N, N, 1, gl.RGBA, gl.UNSIGNED_BYTE, a), gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tB), gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, N, N, 1, gl.RGBA, gl.UNSIGNED_BYTE, b), progress(++done / TEXN); };
      const here = (i) => { x.kt_tex(i, N); put(i, new Uint8Array(x.memory.buffer, x.kt_ptr(6), N * N * 4), new Uint8Array(x.memory.buffer, x.kt_ptr(7), N * N * 4)); };
      // ほかの芯(CPU)で手分けする。だめなら、ここで作る
      const q = Array.from({ length: TEXN }, (_, i) => i);
      const nw = Math.min(6, Math.max(1, (navigator.hardwareConcurrency || 4) - 1));
      try {
        await Promise.all(Array.from({ length: nw }, () => new Promise((ok, ng) => {
          const w = new Worker("js/kart/texworker.js" + this.ver);
          const next = () => { if (!q.length) { w.terminate(), ok(); return; } w.postMessage({ i: q.shift(), n: N, m: this.core.module }); };
          w.onmessage = (e) => { put(e.data.i, new Uint8Array(e.data.a), new Uint8Array(e.data.b)), next(); };
          w.onerror = (e) => { w.terminate(), ng(e); };
          next();
        })));
      } catch (e) { for (let i = 0; i < TEXN; i++) here(i), await new Promise((r) => setTimeout(r)); }
      for (const t of [this.tA, this.tB]) gl.activeTexture(gl.TEXTURE15), gl.bindTexture(gl.TEXTURE_2D_ARRAY, t), gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
      x.kt_rip(256, 32);
      this.tRip = G.tex(gl, gl.TEXTURE_2D_ARRAY, 256, 256, 32, gl.RG8, gl.LINEAR, gl.REPEAT, 6);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1), gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, 0, 256, 256, 32, gl.RG, gl.UNSIGNED_BYTE, new Uint8Array(x.memory.buffer, x.kt_ptr(8), 256 * 256 * 64)), gl.generateMipmap(gl.TEXTURE_2D_ARRAY), gl.bindTexture(gl.TEXTURE_2D_ARRAY, null), gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    }
    images(sg, lm, ld, s0, s1) {
      const gl = this.gl;
      gl.activeTexture(gl.TEXTURE15);
      const up = (im, f, lv, wrap = gl.CLAMP_TO_EDGE) => { const t = G.tex(gl, gl.TEXTURE_2D, im.width, im.height, 0, f, gl.LINEAR, wrap, lv); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, im); if (lv > 1) gl.generateMipmap(gl.TEXTURE_2D); return t; };
      this.tSign = up(sg, gl.SRGB8_ALPHA8, 7);
      if (this.aniso) gl.texParameterf(gl.TEXTURE_2D, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
      gl.texParameterf(gl.TEXTURE_2D, gl.TEXTURE_MAX_LOD, 5.2);
      this.tLMD = up(ld, gl.RGBA8, 1);
      const raw = up(lm, gl.RGBA8, 1);
      this.tLM = G.tex(gl, gl.TEXTURE_2D, lm.width, lm.height, 0, gl.RGBA16F, gl.LINEAR, gl.CLAMP_TO_EDGE, 1);
      const f = G.fbo(gl, this.tLM), p = G.finish(gl, this.P.decode, TU);
      gl.useProgram(p.p), gl.viewport(0, 0, lm.width, lm.height), gl.disable(gl.DEPTH_TEST), gl.disable(gl.BLEND), gl.disable(gl.CULL_FACE), this.bind("uT", raw), gl.bindVertexArray(this.empty), gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null), gl.deleteFramebuffer(f), gl.deleteTexture(raw);
      // 3D の格子: 平らな絵から読みもどして、立体の絵に積む
      const g = GRID, read = (im) => { const t = up(im, gl.RGBA8, 1), fb = G.fbo(gl, t), a = new Uint8Array(im.width * im.height * 4); gl.readPixels(0, 0, im.width, im.height, gl.RGBA, gl.UNSIGNED_BYTE, a), gl.bindFramebuffer(gl.FRAMEBUFFER, null), gl.deleteFramebuffer(fb), gl.deleteTexture(t); return a; };
      const a = read(s0), b = read(s1), n = g.nx * g.ny * g.nz, A = new Uint16Array(n * 4), B = new Uint8Array(n * 4), one = G.half(1);
      const L = Float32Array.from({ length: 256 }, (_, i) => G.half((2 ** ((i / 255) * Math.log2(1025)) - 1) / 64));
      for (let y = 0; y < g.ny; y++) for (let z = 0; z < g.nz; z++) for (let i = 0; i < g.nx; i++) { const s = (((y >> 2) * g.nz + z) * s0.width + (y & 3) * g.nx + i) * 4, d = ((y * g.nz + z) * g.nx + i) * 4; A[d] = L[a[s]], A[d + 1] = L[a[s + 1]], A[d + 2] = L[a[s + 2]], A[d + 3] = one, B[d] = b[s], B[d + 1] = b[s + 1], B[d + 2] = b[s + 2], B[d + 3] = 255; }
      gl.activeTexture(gl.TEXTURE15);
      this.tG0 = G.tex(gl, gl.TEXTURE_3D, g.nx, g.nz, g.ny, gl.RGBA16F, gl.LINEAR, gl.CLAMP_TO_EDGE), gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, g.nx, g.nz, g.ny, gl.RGBA, gl.HALF_FLOAT, A);
      this.tG1 = G.tex(gl, gl.TEXTURE_3D, g.nx, g.nz, g.ny, gl.RGBA8, gl.LINEAR, gl.CLAMP_TO_EDGE), gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, g.nx, g.nz, g.ny, gl.RGBA, gl.UNSIGNED_BYTE, B);
      gl.bindTexture(gl.TEXTURE_3D, null);
      for (const i of [sg, lm, ld, s0, s1]) i.close?.();
    }
    // まわりの映り込みを撮る場所(コースにそって約28mごと)
    makeProbes() {
      const gl = this.gl, x = this.core.x, n = x.kt_num(9), p = x.kt_ptr(9), f = new Float32Array(x.memory.buffer, p, n * 19), i32 = new Int32Array(x.memory.buffer, p, n * 19), P = (this.probes = []);
      const k = Math.max(24, Math.min(64, Math.round(n / 26)));
      for (let q = 0; q < k; q++) {
        const o = Math.floor((q * n) / k) * 19, fl = i32[o + 17], sf = i32[o + 18], hw = f[o + 12], l = Math.hypot(f[o + 6], f[o + 8]);
        const w = fl & 16 ? hw + 0.72 : sf === 1 ? 7.15 : sf === 2 ? 6.75 : sf === 3 ? 11.6 : fl & 64 ? 10.1 : 14.1;
        P.push({ p: [f[o], f[o + 1] + 2.4, f[o + 2]], r: [f[o + 6] / l, f[o + 8] / l], w, top: fl & 16 ? f[o + 1] + 4.5 : sf === 1 ? 9 : 46 });
      }
      this.pPP = new Float32Array(P.flatMap((e) => [...e.p, e.top])), this.pPD = new Float32Array(P.flatMap((e) => [...e.r, e.w, e.w]));
      const N = 98, d = new Uint8Array(N * N * 4);
      for (let z = 0; z < N; z++) for (let i = 0; i < N; i++) {
        const X = -190 + ((i + 0.5) * 390) / N, Z = -200 + ((z + 0.5) * 390) / N;
        for (let h = 0; h < 2; h++) {
          let a = 0, b = 0, da = 1e18, db = 1e18;
          P.forEach((e, j) => { const hi = e.p[1] - 2.4 > 5; if (hi !== !!h) return; const D = (e.p[0] - X) ** 2 + (e.p[2] - Z) ** 2; if (D < da) (db = da), (b = a), (da = D), (a = j); else if (D < db) (db = D), (b = j); });
          if (db > 1e17) b = a;
          d[(z * N + i) * 4 + h * 2] = a, d[(z * N + i) * 4 + h * 2 + 1] = b;
        }
      }
      this.tPI = G.tex(gl, gl.TEXTURE_2D, N, N, 0, gl.RGBA8, gl.NEAREST, gl.CLAMP_TO_EDGE), gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, d);
    }
    top() {
      const gl = this.gl, N = 2048;
      this.tOcc = G.tex(gl, gl.TEXTURE_2D, N, N, 0, gl.DEPTH_COMPONENT24, gl.NEAREST, gl.CLAMP_TO_EDGE);
      const f = gl.createFramebuffer(), p = this.P.top;
      gl.bindFramebuffer(gl.FRAMEBUFFER, f), gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.tOcc, 0), gl.drawBuffers([gl.NONE]), gl.readBuffer(gl.NONE);
      gl.viewport(0, 0, N, N), gl.enable(gl.DEPTH_TEST), gl.depthMask(true), gl.depthFunc(gl.LEQUAL), gl.disable(gl.CULL_FACE), gl.disable(gl.BLEND), gl.clearDepth(1), gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(p.p), gl.bindVertexArray(this.vao);
      for (const c of this.chunks) if (!c.kind) gl.drawElements(gl.TRIANGLES, c.count, gl.UNSIGNED_INT, c.first * 4);
      gl.bindVertexArray(null), gl.bindFramebuffer(gl.FRAMEBUFFER, null), gl.deleteFramebuffer(f);
    }
    // まわりの玉: 6つの向きを描いて、八面体の1枚にまとめる
    async capture(progress) {
      const gl = this.gl, N = 128, Q = 256, lv = 6, np = this.probes.length;
      this.tProbe = G.tex(gl, gl.TEXTURE_2D_ARRAY, Q, Q, np, gl.RGBA16F, gl.LINEAR, gl.CLAMP_TO_EDGE, lv);
      this.bindAll();
      const cube = G.tex(gl, gl.TEXTURE_CUBE_MAP, N, N, 0, gl.RGBA16F, gl.LINEAR, gl.CLAMP_TO_EDGE, 8), rb = gl.createRenderbuffer(), f = gl.createFramebuffer(), f2 = gl.createFramebuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb), gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, N, N);
      const D = [[[1, 0, 0], [0, 0, -1], [0, -1, 0]], [[-1, 0, 0], [0, 0, 1], [0, -1, 0]], [[0, 1, 0], [1, 0, 0], [0, 0, 1]], [[0, -1, 0], [1, 0, 0], [0, 0, -1]], [[0, 0, 1], [1, 0, 0], [0, -1, 0]], [[0, 0, -1], [-1, 0, 0], [0, -1, 0]]]; // 前・右・上
      const pr = M.persp(new Float32Array(16), Math.PI / 2, 1, 0.2, 1500), vw = new Float32Array(16), VP = new Float32Array(16);
      const near = this.opt.probeAt; // 試験用: この場所の近くだけ撮る
      const F = this.F.slice();
      for (let i = 0; i < np; i++) {
        const e = this.probes[i];
        if (near && Math.hypot(e.p[0] - near[0], e.p[2] - near[2]) > near[3]) continue;
        for (let k = 0; k < 6; k++) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, f), gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + k, cube, 0), gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
          const [fw, rt, up] = D[k];
          M.mul(VP, pr, M.view(vw, e.p, rt, up, fw));
          this.setView(VP, e.p, rt, up, fw, 1, 1, N, N, 2);
          gl.viewport(0, 0, N, N), gl.enable(gl.DEPTH_TEST), gl.depthMask(true), gl.clearColor(0, 0, 0, 400), gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
          this.drawWorld("lite", VP, e.p, 0, fw[1] ? 1 : 1), this.drawSky("skyL");
        }
        gl.activeTexture(gl.TEXTURE15), gl.bindTexture(gl.TEXTURE_CUBE_MAP, cube), gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
        const p = this.P.octa;
        gl.useProgram(p.p), gl.disable(gl.DEPTH_TEST), gl.disable(gl.CULL_FACE), gl.bindVertexArray(this.empty), gl.bindFramebuffer(gl.FRAMEBUFFER, f2);
        for (let l = 0; l < lv; l++) gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.tProbe, l, i), gl.viewport(0, 0, Q >> l, Q >> l), gl.uniform1f(p.u.uL, Math.max(0, l - 0.2)), gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
        if (i % 4 === 3) progress(i / np), await new Promise((r) => setTimeout(r));
      }
      this.F.set(F);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null), gl.deleteFramebuffer(f), gl.deleteFramebuffer(f2), gl.deleteRenderbuffer(rb), gl.deleteTexture(cube);
      this.first = true;
    }
    // ---- 画面の大きさ ----
    resize() {
      const gl = this.gl, c = this.canvas, W = c.width, H = c.height, w = Math.max(2, Math.round(W * this.scale)), h = Math.max(2, Math.round(H * this.scale));
      if (this.R && this.R.w === w && this.R.h === h) return;
      if (this.R) { for (const t of this.R.tex) gl.deleteTexture(t); for (const f of this.R.fb) gl.deleteFramebuffer(f); for (const r of this.R.rb) gl.deleteRenderbuffer(r); }
      const R = (this.R = { w, h, tex: [], fb: [], rb: [] });
      gl.activeTexture(gl.TEXTURE15);
      const T = (a, b, f, lv = 1, fl = gl.LINEAR) => { const t = G.tex(gl, gl.TEXTURE_2D, Math.max(1, a | 0), Math.max(1, b | 0), 0, f, fl, gl.CLAMP_TO_EDGE, lv); R.tex.push(t); return t; }, FB = (t, d) => { const f = G.fbo(gl, t, d); R.fb.push(f); return f; };
      const RB = (f, s) => { const r = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, r), gl.renderbufferStorageMultisample(gl.RENDERBUFFER, s, f, w, h), R.rb.push(r); return r; };
      R.ms = gl.createFramebuffer(), R.fb.push(R.ms), gl.bindFramebuffer(gl.FRAMEBUFFER, R.ms);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, RB(gl.RGBA16F, this.samples)), gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, RB(gl.DEPTH_COMPONENT24, this.samples));
      R.col = T(w, h, gl.RGBA16F), R.dep = T(w, h, gl.DEPTH_COMPONENT24, 1, gl.NEAREST), R.res = FB(R.col, R.dep);
      R.fog = T(FW * 8, FH * 8, gl.RGBA16F), R.fogF = FB(R.fog);
      const rw = (R.rw = Math.max(2, w >> 1)), rh = (R.rh = Math.max(2, h >> 1));
      R.r0 = T(rw, rh, gl.RGBA16F, 4), R.rd = gl.createRenderbuffer(), R.rb.push(R.rd), gl.bindRenderbuffer(gl.RENDERBUFFER, R.rd), gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, rw, rh);
      R.r0F = FB(R.r0), gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, R.rd);
      R.b = [[rw >> 1, rh >> 1], [rw >> 2, rh >> 2]].map(([a, b]) => { const p = T(a, b, gl.RGBA16F), q = T(a, b, gl.RGBA16F); return { w: Math.max(1, a), h: Math.max(1, b), p, q, pF: FB(p), qF: FB(q) }; });
      R.bl = [];
      for (let i = 1, a = w >> 1, b = h >> 1; i <= 7 && a > 3 && b > 3; i++, a >>= 1, b >>= 1) { const d = T(a, b, gl.R11F_G11F_B10F), u = T(a, b, gl.R11F_G11F_B10F); R.bl.push({ w: a, h: b, d, u, dF: FB(d), uF: FB(u) }); }
      if (!this.ex) { this.ex = G.tex(gl, gl.TEXTURE_2D, 1, 1, 0, gl.RGBA16F, gl.NEAREST, gl.CLAMP_TO_EDGE), this.exF = G.fbo(gl, this.ex), gl.clearColor(1.3, 0, 0, 1), gl.clear(gl.COLOR_BUFFER_BIT); }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null), (this.first = true);
    }
    bindAll() {
      const gl = this.gl, R = this.R;
      this.bind("uA", this.tA, gl.TEXTURE_2D_ARRAY), this.bind("uB", this.tB, gl.TEXTURE_2D_ARRAY), this.bind("uSign", this.tSign), this.bind("uLM", this.tLM), this.bind("uLMD", this.tLMD), this.bind("uG0", this.tG0, gl.TEXTURE_3D), this.bind("uG1", this.tG1, gl.TEXTURE_3D);
      this.bind("uProbe", this.tProbe, gl.TEXTURE_2D_ARRAY), this.bind("uPIdx", this.tPI), this.bind("uRip", this.tRip, gl.TEXTURE_2D_ARRAY), this.bind("uOcc", this.tOcc);
      if (R) this.bind("uFog", R.fog), this.bind("uR0", R.r0), this.bind("uR1", R.b[0].q), this.bind("uR2", R.b[1].q);
    }
    setView(VP, eye, r, u, f, tx, ty, w, h, mode) {
      const F = this.F, gl = this.gl;
      F.set(VP, U.vp), F.set(eye, U.eye), (F[U.eye + 3] = this.time), F.set([w, h, 1 / w, 1 / h], U.res), (F[U.misc] = mode);
      if (!F[U.misc + 3]) F[U.misc + 3] = 1;
      F.set([r[0] * tx, r[1] * tx, r[2] * tx, 0, u[0] * ty, u[1] * ty, u[2] * ty, 0, f[0], f[1], f[2], 0, 0.6, 240, FOGN, 0], U.cx);
      gl.bindBuffer(gl.UNIFORM_BUFFER, this.ubo), gl.bufferSubData(gl.UNIFORM_BUFFER, 0, F);
    }
    // 見える升だけを、近い順に描く
    drawWorld(prog, VP, eye, kind, sign) {
      const gl = this.gl, p = this.P[prog], pl = (this._pl ||= new Float32Array(24)), v = [];
      M.planes(pl, VP);
      for (const c of this.chunks) {
        if (c.kind !== kind) continue;
        let ok = true;
        for (let i = 0; i < 5 && ok; i++) { const a = pl[i * 4], b = pl[i * 4 + 1], d = pl[i * 4 + 2]; if (a * (a > 0 ? c.hi[0] : c.lo[0]) + b * (b > 0 ? c.hi[1] : c.lo[1]) + d * (d > 0 ? c.hi[2] : c.lo[2]) + pl[i * 4 + 3] < 0) ok = false; }
        if (!ok) continue;
        const x = Math.max(c.lo[0] - eye[0], 0, eye[0] - c.hi[0]), z = Math.max(c.lo[2] - eye[2], 0, eye[2] - c.hi[2]);
        c.d = x * x + z * z, v.push(c);
      }
      v.sort((a, b) => a.d - b.d);
      gl.useProgram(p.p), gl.enable(gl.DEPTH_TEST), gl.depthFunc(gl.LEQUAL), gl.enable(gl.CULL_FACE), gl.cullFace(gl.BACK), gl.frontFace(sign < 0 ? gl.CW : gl.CCW), gl.bindVertexArray(this.vao);
      if (kind) gl.disable(gl.CULL_FACE);
      if (this.multi) { for (let i = 0; i < v.length; i++) this.offs[i] = v[i].first * 4, this.cnts[i] = v[i].count; if (v.length) this.multi.multiDrawElementsWEBGL(gl.TRIANGLES, this.cnts, 0, gl.UNSIGNED_INT, this.offs, 0, v.length); }
      else for (const c of v) gl.drawElements(gl.TRIANGLES, c.count, gl.UNSIGNED_INT, c.first * 4);
      this.stat = (this.stat || 0) + v.reduce((s, c) => s + c.count / 3, 0);
      gl.bindVertexArray(null), gl.frontFace(gl.CCW);
    }
    drawSky(prog) { const gl = this.gl; gl.useProgram(this.P[prog].p), gl.enable(gl.DEPTH_TEST), gl.depthFunc(gl.LEQUAL), gl.depthMask(false), gl.disable(gl.CULL_FACE), gl.bindVertexArray(this.empty), gl.drawArrays(gl.TRIANGLES, 0, 3), gl.depthMask(true); }
    full(p, fb, w, h) { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, fb), gl.viewport(0, 0, w, h), gl.useProgram(p.p), gl.bindVertexArray(this.empty), gl.drawArrays(gl.TRIANGLES, 0, 3); }

    // ---- 1コマ ----
    // s: { time, eye, right, up, fwd, fov(ラジアン・縦), plane, vel(目の速さ), rain, flash, fog, lights, bikes, blur, drops, expo, fade, white }
    frame(s) {
      const gl = this.gl, R = this.R, F = this.F, w = R.w, h = R.h, as = w / h;
      this.time = s.time % 3600, this.stat = 0;
      const ty = Math.tan(s.fov / 2), tx = ty * as;
      const pr = M.persp((this._pr ||= new Float32Array(16)), s.fov, as, 0.12, 1500), vw = M.view((this._vw ||= new Float32Array(16)), s.eye, s.right, s.up, s.fwd), VP = M.mul(this.VP, pr, vw);
      const mr = M.reflect((this._mr ||= new Float32Array(16)), s.plane), mv = M.mul((this._mv ||= new Float32Array(16)), VP, mr);
      if (this.first) this.prevVP.set(VP);
      F.set(mv, U.mir), F.set(s.plane, U.plane), (F[U.misc + 1] = s.flash || 0), (F[U.misc + 2] = s.rain ?? 1), (F[U.misc + 3] = s.fog ?? 1);
      F.fill(0, U.bike, U.n);
      for (let i = 0; i < NB; i++) F.set(s.bikes?.[i] || [0, -999, 0, 0], U.bike + i * 4), (F[U.bikeH + i * 4] = s.bikes?.[i]?.[4] || 0);
      (s.lights || []).slice(0, NL).forEach((l, i) => { F.set([l.p[0], l.p[1], l.p[2], l.r], U.lp + i * 4), F.set([l.c[0], l.c[1], l.c[2], l.in || 0], U.lc + i * 4), F.set([...(l.d || [0, -1, 0]), l.out || 0], U.ld + i * 4); });
      this.bindAll();
      gl.disable(gl.BLEND), gl.disable(gl.DEPTH_TEST), gl.disable(gl.CULL_FACE), gl.depthMask(true), gl.colorMask(true, true, true, true);
      // 1) 霧
      this.setView(VP, s.eye, s.right, s.up, s.fwd, tx, ty, w, h, 0);
      this.full(this.P.fog, R.fogF, FW * 8, FH * 8);
      // 2) 路面に映る世界
      const rf = (v, d) => { const [a, b, c, k] = s.plane, q = 2 * (a * v[0] + b * v[1] + c * v[2] + (d ? k : 0)); return [v[0] - q * a, v[1] - q * b, v[2] - q * c]; };
      const e2 = rf(s.eye, 1), r2 = rf(s.right), u2 = rf(s.up), f2 = rf(s.fwd);
      this.setView(mv, e2, r2, u2, f2, tx, ty, R.rw, R.rh, 1);
      gl.bindFramebuffer(gl.FRAMEBUFFER, R.r0F), gl.viewport(0, 0, R.rw, R.rh), gl.enable(gl.DEPTH_TEST), gl.clearColor(0, 0, 0, 400), gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (s.reflect !== false) {
        this.drawWorld("lite", mv, e2, 0, -1);
        for (const l of this.layers) l.draw?.(this, "mirror", mv, e2);
        this.drawSky("skyL");
      }
      gl.disable(gl.DEPTH_TEST), gl.disable(gl.CULL_FACE);
      gl.activeTexture(gl.TEXTURE15), gl.bindTexture(gl.TEXTURE_2D, R.r0), gl.generateMipmap(gl.TEXTURE_2D);
      const B = this.P.blur, blur = (src, dst, W, H, dx, dy, l) => { gl.useProgram(B.p), gl.uniform2f(B.u.uD, dx, dy), gl.uniform1f(B.u.uL, l), this.bind("uT", src), this.full(B, dst, W, H); };
      const [b0, b1] = R.b;
      blur(R.r0, b0.pF, b0.w, b0.h, 0.0025, 0, 1), blur(b0.p, b0.qF, b0.w, b0.h, 0, 0.022, 0);
      blur(b0.q, b1.pF, b1.w, b1.h, 0.009, 0, 0), blur(b1.p, b1.qF, b1.w, b1.h, 0, 0.045, 0), blur(b1.q, b1.pF, b1.w, b1.h, 0.004, 0, 0), blur(b1.p, b1.qF, b1.w, b1.h, 0, 0.09, 0);
      // 3) 本番
      this.setView(VP, s.eye, s.right, s.up, s.fwd, tx, ty, w, h, 0);
      this.bindAll();
      gl.bindFramebuffer(gl.FRAMEBUFFER, R.ms), gl.viewport(0, 0, w, h), gl.enable(gl.DEPTH_TEST), gl.clearColor(0, 0, 0, 0), gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      for (const l of this.layers) l.draw?.(this, "main", VP, s.eye);
      this.drawWorld("world", VP, s.eye, 0, 1), this.drawSky("sky");
      // すける物: ガラス・光の粒・雨
      gl.enable(gl.BLEND), gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE), gl.depthMask(false);
      this.drawWorld("glass", VP, s.eye, 1, 1);
      gl.blendEquationSeparate(gl.FUNC_ADD, gl.MAX); // 光の粒と選手のまわりの物は、背景といっしょにぶれさせない(印を残す)
      for (const l of this.layers) l.drawT?.(this, VP, s.eye);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ZERO, gl.ONE), gl.disable(gl.CULL_FACE), gl.bindVertexArray(this.empty);
      if ((s.rain ?? 1) > 0.01) {
        const p = this.P.rain, v = s.vel || [0, 0, 0];
        gl.useProgram(this.P.spl.p), gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1300);
        gl.useProgram(p.p), gl.uniform4f(p.u.uCam, v[0], v[1], v[2], s.shutter || 1 / 60);
        gl.uniform4f(p.u.uBox, 22, 13, 26, 1), gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 5200);
        gl.uniform4f(p.u.uBox, 60, 24, 70, 2), gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 11000);
      }
      gl.depthMask(true), gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, R.ms), gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, R.res), gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, R.ms), gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);
      // 4) にじみ
      gl.disable(gl.DEPTH_TEST);
      const D = this.P.down, Q = this.P.up;
      let src = R.col, sw = w, sh = h;
      R.bl.forEach((b, i) => { gl.useProgram(D.p), gl.uniform4f(D.u.uP, 1 / sw, 1 / sh, i ? 0 : 1, 0), this.bind("uT", src), this.full(D, b.dF, b.w, b.h), (src = b.d), (sw = b.w), (sh = b.h); });
      const X = this.P.expo, E = R.bl[Math.min(2, R.bl.length - 1)];
      gl.useProgram(X.p), gl.uniform2f(X.u.uK, 1.3, this.first ? 1 : 1 - Math.exp(-(s.dt || 0.016) * 1.6)), this.bind("uT", E.d), gl.enable(gl.BLEND), gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ZERO), this.full(X, this.exF, 1, 1), gl.disable(gl.BLEND);
      const n = R.bl.length, wt = [0.34, 0.3, 0.3, 0.34, 0.4, 0.46, 0.5];
      for (let i = n - 1; i >= 0; i--) { // 大きいぼけから順に足す
        const b = R.bl[i];
        gl.useProgram(Q.p), gl.uniform4f(Q.u.uP, 1 / b.w, 1 / b.h, 0, wt[i] ?? 0.3), this.bind("uT", b.d), this.full(Q, b.uF, b.w, b.h);
        if (i < n - 1) { const c = R.bl[i + 1]; gl.enable(gl.BLEND), gl.blendFunc(gl.ONE, gl.ONE), gl.uniform4f(Q.u.uP, 1 / c.w, 1 / c.h, 0, 0.72), this.bind("uT", c.u), this.full(Q, b.uF, b.w, b.h), gl.disable(gl.BLEND); }
      }
      // 5) 仕上げ
      const O = this.P.post, inv = M.inv((this._iv ||= new Float32Array(16)), VP);
      gl.useProgram(O.p), gl.uniformMatrix4fv(O.u.uInv, false, inv), gl.uniformMatrix4fv(O.u.uPrev, false, this.prevVP);
      gl.uniform1f(O.u.uUp, this.scale < 0.985 ? 1 : 0), gl.uniform4f(O.u.uQ, this.first ? 0 : (s.blur ?? 0.5), s.drops || 0, s.chroma ?? 0.0075, s.fade || 0), gl.uniform4f(O.u.uQ2, s.expo ?? 1, 0, s.white || 0, s.sat ?? 1.06);
      gl.activeTexture(gl.TEXTURE0), gl.bindTexture(gl.TEXTURE_2D, R.bl[0].u), gl.activeTexture(gl.TEXTURE1), gl.bindTexture(gl.TEXTURE_2D, R.dep), gl.activeTexture(gl.TEXTURE2), gl.bindTexture(gl.TEXTURE_2D, this.ex), this.bind("uT", R.col);
      this.full(O, null, this.canvas.width, this.canvas.height);
      gl.activeTexture(gl.TEXTURE0), gl.bindTexture(gl.TEXTURE_2D, null), gl.activeTexture(gl.TEXTURE1), gl.bindTexture(gl.TEXTURE_2D, null), gl.activeTexture(gl.TEXTURE2), gl.bindTexture(gl.TEXTURE_2D, null), this.bind("uT", null);
      gl.bindVertexArray(null), this.prevVP.set(VP), (this.first = false);
    }
  }
  KT.Renderer = Renderer, (KT.TU = TU), (KT.GRID = GRID), (KT.loadImg = loadImg), (KT.UBO = U);

  // C++ の芯(core.wasm)を動かす
  KT.loadCore = async (url) => {
    const r = await fetch(url), module = await WebAssembly.compile(await r.arrayBuffer()), imp = {};
    for (const i of WebAssembly.Module.imports(module)) (imp[i.module] ??= {})[i.name] = () => 0;
    const x = (await WebAssembly.instantiate(module, imp)).exports;
    x._initialize();
    return { x, module };
  };
})();
