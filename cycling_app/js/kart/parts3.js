// 本物の街・マグマの谷(three.js の絵)の中に、C++ の芯(core.wasm)が持っている物を描く:
// アイテム・箱・コイン・火花や煙・ジャンプ台・ダッシュ板・コースのふちを閉じる柵。形は、雨あかり市と同じ物(kart/src/parts.cpp)
(() => {
  const KT = (window.KT ||= {}), ST = 24; // ST: 1個ぶんの数
  const ATTR = `attribute vec4 i0; attribute vec4 i1; attribute vec4 i2; attribute vec4 iA; attribute vec4 iB; attribute vec4 iG; attribute float aM; attribute vec4 aC;
varying vec3 vQ; varying vec4 vC; varying vec4 vG; varying vec3 vA; varying vec3 vB; varying float vM; varying vec2 vU;
`, VARY = `varying vec3 vQ; varying vec4 vC; varying vec4 vG; varying vec3 vA; varying vec3 vB; varying float vM; varying vec2 vU;
`;
  const NRM = `vec3 objectNormal=normalize(vec3(dot(i0.xyz,normal),dot(i1.xyz,normal),dot(i2.xyz,normal)));`;
  const POS = `vec4 pp_=vec4(position,1.); vec3 transformed=vec3(dot(i0,pp_),dot(i1,pp_),dot(i2,pp_)); vQ=position; vC=aC; vG=iG; vA=iA.rgb*iA.rgb; vB=iB.rgb*iB.rgb; vM=aM; vU=uv;`;
  const OUT = `
#include <tonemapping_fragment>
#include <encodings_fragment>
`;

  KT.Parts3 = class {
    // o: { THREE, x: wasm の関数, scene, H(x, z): 画面に出ている道の面の高さ }
    constructor(o) {
      Object.assign(this, o);
      const T = this.THREE, x = this.x, root = (this.root = new T.Group());
      (root.name = "kart"), (root.matrixAutoUpdate = false), this.scene.add(root);
      this.u = { uT: { value: 0 }, uSky: { value: new T.Vector3(1, 1, 1) }, uGnd: { value: new T.Vector3(0.3, 0.3, 0.3) }, uAmb: { value: new T.Vector3(1, 1, 1) }, uCam: { value: new T.Vector4() }, uEm: { value: 1 } };
      const nP = x.kt_num(22), nS = x.kt_num(107), nv = x.kt_num(20), pv = x.kt_ptr(20), D = new DataView(x.memory.buffer), rg = new Int32Array(x.memory.buffer, x.kt_ptr(22), nP * 2).slice(), ix = new Uint32Array(x.memory.buffer, x.kt_ptr(21), x.kt_num(21));
      // 頂点(28バイトずつ)を、three.js の並びに直す
      const V = (this.V = { p: new Float32Array(nv * 3), n: new Float32Array(nv * 3), m: new Float32Array(nv), u: new Float32Array(nv * 2), c: new Uint8Array(nv * 4) });
      for (let i = 0, a = pv; i < nv; i++, a += 28) {
        for (let k = 0; k < 3; k++) (V.p[i * 3 + k] = D.getFloat32(a + k * 4, true)), (V.n[i * 3 + k] = D.getInt8(a + 12 + k) / 127);
        (V.m[i] = D.getUint8(a + 15)), (V.u[i * 2] = D.getInt16(a + 16, true) / 256), (V.u[i * 2 + 1] = D.getInt16(a + 18, true) / 256);
        for (let k = 0; k < 4; k++) V.c[i * 4 + k] = D.getUint8(a + 24 + k);
      }
      this.solid = this.solidMat(), (this.depth = this.depthMat()), (this.clear = this.clearMat());
      this.part = [];
      for (let k = 0; k < nP; k++) this.part.push({ k, clear: k >= nS, ix: ix.slice(rg[k * 2], rg[k * 2] + rg[k * 2 + 1]), mesh: null, cap: 0 });
      this.dots(), this.boards();
    }
    // ---------- アイテムなど ----------
    solidMat() {
      const m = new this.THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0 }), u = this.u;
      m.onBeforeCompile = (s) => {
        s.uniforms.uEm = u.uEm;
        s.vertexShader = ATTR + s.vertexShader.replace("#include <beginnormal_vertex>", NRM).replace("#include <begin_vertex>", POS);
        s.fragmentShader = VARY + "uniform float uEm;\n" + s.fragmentShader
          .replace("#include <color_fragment>", `int M_=int(vM+.5); vec3 al=vC.rgb*vC.rgb,em=vec3(0.); float ro=mix(.08,.8,vC.a),me=0.;
  if(M_==35){ em=al*vC.a*vC.a*4.5*uEm; al*=.25; }
  else if(M_==46){ em=vG.rgb*vC.a*.42*uEm; al=vec3(.03); ro=.2; }
  else if(M_==44) al=vA; else if(M_==45) al=vB;
  else if(M_==47){ al=vec3(.018); ro=.3; }
  else if(M_==48){ me=1.; ro=.18; al=mix(al,vec3(1.),.15); }
  else if(M_==49){ al*=.8; ro=.65; }
  diffuseColor.rgb=al;`)
          .replace("#include <roughnessmap_fragment>", "float roughnessFactor=ro;").replace("#include <metalnessmap_fragment>", "float metalnessFactor=me;").replace("#include <emissivemap_fragment>", "totalEmissiveRadiance=em;");
      };
      m.customProgramCacheKey = () => "kart-part";
      return m;
    }
    depthMat() {
      const T = this.THREE, m = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking });
      m.onBeforeCompile = (s) => { s.vertexShader = ATTR + s.vertexShader.replace("#include <begin_vertex>", POS); };
      m.customProgramCacheKey = () => "kart-part-depth";
      return m;
    }
    blend(m) { const T = this.THREE; return Object.assign(m, { transparent: true, depthWrite: false, blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneMinusSrcAlphaFactor }); }
    // すける物: 箱・泡・光のまく・ビニールがさ・はじけた輪
    clearMat() {
      return this.blend(new this.THREE.ShaderMaterial({
        uniforms: this.u, side: this.THREE.DoubleSide,
        vertexShader: ATTR + `varying vec3 vP; varying vec3 vW;
void main(){ ${NRM} ${POS} vP=transformed; vW=objectNormal; gl_Position=projectionMatrix*viewMatrix*vec4(transformed,1.); }`,
        fragmentShader: VARY + `varying vec3 vP; varying vec3 vW; uniform vec3 uSky; uniform vec3 uGnd; uniform vec3 uAmb; uniform float uT;
void main(){
  vec3 V=normalize(cameraPosition-vP),N=normalize(vW); if(dot(N,V)<0.) N=-N; float nv=clamp(dot(N,V),0.,1.),a; vec3 c,r=reflect(-V,N),R=mix(uGnd,uSky,smoothstep(-.15,.4,r.y))+uSky*4.*smoothstep(.985,1.,dot(r,normalize(vec3(.45,.8,.35)))); int M=int(vM+.5);
  float fr=.05+.95*pow(1.-nv,4.5);
  if(M==46){ float e=1.-abs(vQ.y)/.42; a=0.; c=vG.rgb*e*e*.6; }
  else if(vC.a<.5){ float rib=smoothstep(.02,.0,abs(fract(atan(vQ.x,vQ.z)/6.28318*8.+.5)-.5)*length(vQ.xz)*.8); a=mix(.10,.55,rib)+.25*pow(1.-nv,2.); c=uAmb*vec3(.85,.92,1.)*a*.7+R*fr; a+=fr*.5; }
  else { vec3 ir=.5+.5*cos(6.28318*(vec3(0.,.33,.67)+nv*1.3+vQ.y*.6+uT*.15)); float rim=pow(1.-nv,2.2); c=R*mix(vec3(fr),ir*fr*1.6,.6)+(ir*.8+.2)*rim*(.4+.6*uAmb)*vG.w*1.2+vG.rgb*(.5+rim*3.); a=(.06+.46*rim)*vG.w; }
  gl_FragColor=vec4(max(c,0.),1.);${OUT}  gl_FragColor.a=clamp(a,0.,1.);
}`,
      }));
    }
    mesh(p, n) {
      const T = this.THREE, V = this.V;
      if (!p.mesh) {
        // この部品が使う頂点だけを抜き出す
        let a = 1e9, b = 0;
        for (const i of p.ix) (a = Math.min(a, i)), (b = Math.max(b, i));
        const g = (p.g = new T.InstancedBufferGeometry());
        g.setAttribute("position", new T.BufferAttribute(V.p.slice(a * 3, b * 3 + 3), 3)), g.setAttribute("normal", new T.BufferAttribute(V.n.slice(a * 3, b * 3 + 3), 3)), g.setAttribute("uv", new T.BufferAttribute(V.u.slice(a * 2, b * 2 + 2), 2)), g.setAttribute("aM", new T.BufferAttribute(V.m.slice(a, b + 1), 1)), g.setAttribute("aC", new T.BufferAttribute(V.c.slice(a * 4, b * 4 + 4), 4, true));
        g.setIndex(new T.BufferAttribute(p.ix.map((i) => i - a), 1));
        const m = (p.mesh = new T.Mesh(g, p.clear ? this.clear : this.solid));
        (m.frustumCulled = false), (m.matrixAutoUpdate = false), (m.name = "kart-part"), (m.customDepthMaterial = this.depth), (m.castShadow = !p.clear), (m.renderOrder = p.clear ? 6 : 0), this.root.add(m);
      }
      if (n > p.cap) {
        p.cap = Math.max(8, Math.ceil(n * 1.5));
        const b = (p.ib = new T.InstancedInterleavedBuffer(new Float32Array(p.cap * ST), ST, 1));
        b.setUsage(T.DynamicDrawUsage);
        ["i0", "i1", "i2", "iA", "iB", "iG"].forEach((k, i) => p.g.setAttribute(k, new T.InterleavedBufferAttribute(b, 4, i * 4)));
      }
      return p;
    }
    // ---------- 火花・煙・しぶき・紙吹雪 ----------
    dots() {
      const T = this.THREE, g = new T.InstancedBufferGeometry();
      g.setAttribute("position", new T.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3)), g.setIndex([0, 1, 2, 2, 1, 3]);
      const m = this.blend(new T.ShaderMaterial({
        uniforms: this.u, side: T.DoubleSide,
        vertexShader: `attribute vec4 iP; attribute vec4 iV; attribute vec4 iC; uniform vec4 uCam; uniform vec3 uAmb; uniform float uT; varying vec2 q; varying vec4 c; varying float vT; varying float sd;
void main(){
  vT=iV.w; int T_=int(iV.w+.5); vec2 k=position.xy; q=k; vec3 p=iP.xyz; float s=iP.w; sd=fract(float(gl_InstanceID)*.618);
  vec3 X=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]),Y=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]),w; c=iC;
  if(T_<2){ vec3 v=(iV.xyz-uCam.xyz)*uCam.w*(T_==1?1.5:1.),e=normalize(p-cameraPosition),d=v-e*dot(v,e); float l=length(d); vec3 u=l>1e-4?d/l:Y,sx=normalize(cross(u,e)); float h=max(s*.5,l*.5+s*.4); w=p+u*k.y*h+sx*k.x*s*.5; c.a*=min(1.,s*2.2/h+.25); }
  else if(T_==3){ float t=uT*(5.+4.*sd)+sd*40.; vec3 a=vec3(cos(t),sin(t*.7)*.6,sin(t)),b=normalize(cross(a,vec3(.3,1.,.2))); w=p+(a*k.x+b*k.y*.62)*s*.6; }
  else w=p+(X*k.x+Y*k.y)*s;
  if(T_!=1&&T_!=4) c.rgb*=uAmb;
  vec4 mv=viewMatrix*vec4(w,1.); c.a*=smoothstep(.25,T_==2||T_>3?1.1+s*2.4:1.1,-mv.z); gl_Position=projectionMatrix*mv;
}`,
        fragmentShader: `varying vec2 q; varying vec4 c; varying float vT; varying float sd;
float h1(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y); }
void main(){
  int T_=int(vT+.5); float r=dot(q,q),a=c.a,al; vec3 e;
  if(T_==0){ float s=smoothstep(1.,.2,abs(q.x))*smoothstep(1.,.35,abs(q.y)),hl=smoothstep(.5,.0,length(q-vec2(-.25,.3))); a*=s*.62; e=c.rgb*(.9+1.6*hl)*a; al=a*.55; }
  else if(T_==1){ float s=smoothstep(1.,.0,abs(q.x))*smoothstep(1.,.2,abs(q.y)); e=(c.rgb*c.rgb*3.4+vec3(.12))*s*a; al=clamp(max(e.r,max(e.g,e.b))*1.6,0.,1.)*.9; }
  else if(T_==2){ float s=exp(-r*3.)*smoothstep(1.,.5,r); a*=s*(.7+.6*vn(q*2.5+sd*50.)); e=c.rgb*1.1*a; al=a*.9; }
  else if(T_==3){ e=c.rgb*(gl_FrontFacing?1.1:.65)*a; al=a; }
  else if(T_==4){ float s=exp(-r*4.5)*smoothstep(1.,.4,r); e=c.rgb*s*a*.9; al=clamp(max(e.r,max(e.g,e.b))*.9,0.,1.)*.6; }
  else { float l=sqrt(r); if(l>1.) discard; float rim=smoothstep(.62,.98,l)*smoothstep(1.,.96,l),hl=smoothstep(.22,.05,length(q-vec2(-.38,.42))); vec3 ir=.5+.5*cos(6.28*(vec3(0.,.33,.67)+l+sd)); a*=.10+.75*rim+hl; e=c.rgb*(.6+ir*.7+hl*3.)*a; al=a*.7; }
  if(al<.002&&max(e.r,max(e.g,e.b))<.002) discard;
  gl_FragColor=vec4(e,1.);${OUT}  gl_FragColor.a=al;
}`,
      }));
      const q = (this.dot = { g, cap: 0, mesh: new T.Mesh(g, m) });
      (q.mesh.frustumCulled = false), (q.mesh.matrixAutoUpdate = false), (q.mesh.renderOrder = 7), (q.mesh.name = "kart-dots"), this.root.add(q.mesh);
    }
    // 毎コマ: C++ が書いた置き場所を、描く形に移す。cam: { v: カメラの速さ[3], sh: シャッターの長さ(秒) }
    frame(t, cam) {
      const x = this.x, B = x.memory.buffer, T = this.THREE, n = x.kt_num(34), dr = new Int32Array(B, x.kt_ptr(34), n * 3), N = x.kt_num(33), f = new Float32Array(B, x.kt_ptr(33), N * 18), b = new Uint8Array(B, x.kt_ptr(33), N * 72);
      (this.u.uT.value = t), this.u.uCam.value.set(cam.v[0], cam.v[1], cam.v[2], cam.sh);
      for (const p of this.part) if (p.mesh) p.mesh.visible = false;
      for (let i = 0; i < n; i++) {
        const c = dr[i * 3 + 2], p = this.mesh(this.part[dr[i * 3]], c), a = p.ib.array;
        for (let j = 0, s = dr[i * 3 + 1], o = 0; j < c; j++, s++, o += ST) {
          const k = s * 18, q = s * 72 + 48;
          for (let m = 0; m < 12; m++) a[o + m] = f[k + m];
          for (let m = 0; m < 8; m++) a[o + 12 + m] = b[q + m] / 255;
          for (let m = 0; m < 4; m++) a[o + 20 + m] = f[k + 14 + m];
        }
        (p.ib.updateRange.count = c * ST), (p.ib.needsUpdate = true), (p.g.instanceCount = c), (p.mesh.visible = true);
      }
      const d = this.dot, m = x.kt_num(37);
      d.mesh.visible = m > 0;
      if (m) {
        if (m > d.cap) {
          d.cap = Math.max(256, m * 2), (d.ib = new T.InstancedInterleavedBuffer(new Float32Array(d.cap * 12), 12, 1)), d.ib.setUsage(T.DynamicDrawUsage);
          ["iP", "iV", "iC"].forEach((k, i) => d.g.setAttribute(k, new T.InterleavedBufferAttribute(d.ib, 4, i * 4)));
        }
        d.ib.array.set(new Float32Array(B, x.kt_ptr(37), m * 12)), (d.ib.updateRange.count = m * 12), (d.ib.needsUpdate = true), (d.g.instanceCount = m);
      }
    }
    // 空・地面の明るさ(すける物の映り込みと、煙・しぶきの明るさ)
    light(sky, gnd, amb, em) { this.u.uSky.value.set(...sky), this.u.uGnd.value.set(...gnd), this.u.uAmb.value.set(...amb), (this.u.uEm.value = em); }

    // ---------- ジャンプ台・ダッシュ板・柵 ----------
    tex(w, h, f, rep) {
      const T = this.THREE, c = document.createElement("canvas");
      (c.width = w), (c.height = h), f(c.getContext("2d"), w, h);
      const t = new T.CanvasTexture(c);
      (t.encoding = T.sRGBEncoding), (t.anisotropy = 8);
      if (rep) t.wrapS = t.wrapT = T.RepeatWrapping;
      return t;
    }
    boards() {
      const T = this.THREE;
      // 台の上: すべり止めの黒い板・両わきの黄色と黒のしま・大きな矢じり
      const top = this.tex(512, 1024, (g, w, h) => {
        (g.fillStyle = "#26282b"), g.fillRect(0, 0, w, h);
        for (let i = 0; i < 26000; i++) { const v = 26 + Math.random() * 46; (g.fillStyle = `rgba(${v},${v},${v + 3},.7)`), g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
        for (let y = 0; y < h; y += 256) (g.fillStyle = "rgba(0,0,0,.55)"), g.fillRect(0, y, w, 3), (g.fillStyle = "rgba(255,255,255,.12)"), g.fillRect(0, y + 3, w, 2);
        g.fillStyle = "#f3c21c";
        for (let k = 0; k < 3; k++) { const y = h * (0.86 - k * 0.29), q = w * 0.3, a = h * 0.13, s = h * 0.085; g.beginPath(), g.moveTo(w / 2 - q, y), g.lineTo(w / 2, y - a), g.lineTo(w / 2 + q, y), g.lineTo(w / 2 + q, y - s), g.lineTo(w / 2, y - a - s), g.lineTo(w / 2 - q, y - s), g.fill(); }
        for (const x0 of [0, w - 46]) { g.save(), g.beginPath(), g.rect(x0, 0, 46, h), g.clip(), (g.fillStyle = "#f3c21c"), g.fillRect(x0, 0, 46, h), (g.fillStyle = "#15161a"); for (let y = -60; y < h + 60; y += 64) g.beginPath(), g.moveTo(x0, y), g.lineTo(x0 + 46, y - 46), g.lineTo(x0 + 46, y - 14), g.lineTo(x0, y + 32), g.fill(); g.restore(); }
        for (let i = 0; i < 90; i++) { const x0 = w * (0.3 + 0.4 * Math.random()), y = Math.random() * h; (g.strokeStyle = `rgba(8,8,9,${0.08 + Math.random() * 0.18})`), (g.lineWidth = 3 + Math.random() * 5), g.beginPath(), g.moveTo(x0, y), g.lineTo(x0 + (Math.random() - 0.5) * 12, y - 60 - Math.random() * 260), g.stroke(); }
      });
      // 横と後ろ: 赤と白のしま
      const side = this.tex(256, 128, (g, w, h) => { (g.fillStyle = "#eceae4"), g.fillRect(0, 0, w, h), (g.fillStyle = "#cf2a1c"); for (let x = -h; x < w + h; x += 128) g.beginPath(), g.moveTo(x, h), g.lineTo(x + h, 0), g.lineTo(x + h + 64, 0), g.lineTo(x + 64, h), g.fill(); (g.fillStyle = "rgba(60,50,40,.16)"), g.fillRect(0, h * 0.7, w, h * 0.3); }, true);
      (this.mTop = new T.MeshStandardMaterial({ map: top, roughness: 0.75, metalness: 0.05 })), (this.mSide = new T.MeshStandardMaterial({ map: side, roughness: 0.6, side: T.DoubleSide }));
      // ダッシュ板: 黒いガラスの下で、矢じりの形に光の粒が前へ流れる
      this.mPad = new T.ShaderMaterial({
        uniforms: this.u, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
        vertexShader: `varying vec2 q; varying vec2 sz; attribute vec2 aS; void main(){ q=uv; sz=aS; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
        fragmentShader: `varying vec2 q; varying vec2 sz; uniform float uT; uniform vec3 uAmb;
void main(){
  vec2 m=(q-.5)*sz; vec2 e=.5*sz-abs(m); float ed=min(e.x,e.y),in_=smoothstep(.0,.03,ed);
  float w=fract((m.y+abs(m.x)*.75)/1.25-uT*2.2),ch=smoothstep(.0,.06,w)*smoothstep(.62,.5,w);
  vec2 g=fract(m/.055)-.5; float dot_=smoothstep(.42,.2,length(g)); float px=fwidth(m.x)/.055; dot_=mix(dot_,.55,smoothstep(.25,.8,px));
  float fr=smoothstep(.10,.07,ed)*smoothstep(.02,.05,ed); vec3 hot=mix(vec3(1.,.36,.05),vec3(1.,.85,.25),1.-w*1.6);
  vec3 c=vec3(.012,.013,.016)*(.4+uAmb)+hot*ch*dot_*2.6*step(.12,ed)+vec3(1.,.55,.12)*fr*1.6;
  gl_FragColor=vec4(c,1.);${OUT}  gl_FragColor.a=in_*.97;
}`,
      });
      this.gims = new T.Group(), (this.gims.name = "kart-gims"), this.root.add(this.gims);
      // 柵: 赤と白の、水を入れるプラスチックの柵。曲がり角には矢印の板
      const P = [[-0.21, 0], [-0.21, 0.13], [-0.11, 0.3], [-0.085, 0.8], [0.085, 0.8], [0.11, 0.3], [0.21, 0.13], [0.21, 0]], L = 0.565, v = [], c = [];
      const tri = (a, b, d) => { for (const q of [a, b, d]) { v.push(...q); const k = 0.72 + 0.28 * Math.min(1, q[1] / 0.35); c.push(k, k, k); } };
      for (let i = 0; i < P.length - 1; i++) { const [x0, y0] = P[i], [x1, y1] = P[i + 1], a = [x0, y0, -L], b = [x1, y1, -L], d = [x1, y1, L], e = [x0, y0, L]; tri(a, d, b), tri(a, e, d); }
      for (const z of [-L, L]) for (let i = 1; i < P.length - 1; i++) { const a = [...P[0], z], b = [...P[i], z], d = [...P[i + 1], z]; z > 0 ? tri(a, d, b) : tri(a, b, d); }
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(v, 3)), g.setAttribute("color", new T.Float32BufferAttribute(c, 3)), g.computeVertexNormals();
      this.fence = new T.InstancedMesh(g, new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, side: T.DoubleSide }), 900);
      (this.fence.castShadow = this.fence.receiveShadow = true), (this.fence.frustumCulled = false), (this.fence.count = 0), (this.fence.name = "kart-fence");
      const ar = this.tex(256, 256, (g, w, h) => { (g.fillStyle = "#d4281b"), g.fillRect(0, 0, w, h), (g.fillStyle = "#f6f4ee"); g.beginPath(), g.moveTo(w * 0.2, h * 0.08), g.lineTo(w * 0.52, h * 0.08), g.lineTo(w * 0.86, h * 0.5), g.lineTo(w * 0.52, h * 0.92), g.lineTo(w * 0.2, h * 0.92), g.lineTo(w * 0.54, h * 0.5), g.fill(), (g.strokeStyle = "#f6f4ee"), (g.lineWidth = 9), g.strokeRect(5, 5, w - 10, h - 10); });
      const pg = new T.PlaneGeometry(0.95, 0.95).translate(0, 1.32, 0);
      this.arrow = new T.InstancedMesh(pg, new T.MeshStandardMaterial({ map: ar, roughness: 0.55, side: T.DoubleSide, emissive: 0xffffff, emissiveMap: ar, emissiveIntensity: 0.12 }), 240);
      (this.arrow.castShadow = true), (this.arrow.frustumCulled = false), (this.arrow.count = 0), (this.arrow.name = "kart-arrow");
      this.root.add(this.fence, this.arrow);
    }
    // 道の点(kt_ptr 9)から、(s, d) の場所。y は、画面の道の面に合わせる
    at(s, d, h, o) {
      const S = this.S, n = this.nS, f = Math.max(0, Math.min(n - 1.001, s)), i = Math.floor(f), t = f - i, a = i * 19, b = a + 19, m = (k) => S[a + k] + (S[b + k] - S[a + k]) * t;
      const x = m(0) + m(6) * d, z = m(2) + m(8) * d;
      return o.set(x, this.H(x, z) + h, z);
    }
    smp() { const x = this.x; (this.nS = x.kt_num(9)), (this.S = new Float32Array(x.memory.buffer, x.kt_ptr(9), this.nS * 19)); }
    // 台と板を、いまの置き場所で作り直す(変わった物だけ)
    build() {
      this.smp();
      const T = this.THREE, x = this.x, B = x.memory.buffer, R = new Float32Array(B, x.kt_ptr(47), x.kt_num(47) * 6), P = new Float32Array(B, x.kt_ptr(49), x.kt_num(49) * 4), old = this.gm || new Map(), now = new Map(), len = x.kt_f(0), V = new T.Vector3();
      const add = (key, s, make) => {
        const y = this.at(s, 0, 0, V), k = key + "|" + [y.x, y.y, y.z].map((q) => q.toFixed(2)).join();
        let g = old.get(k);
        if (g) old.delete(k);
        else (g = make()), this.gims.add(g);
        now.set(k, g);
      };
      for (let i = 0; i < R.length; i += 6) if (R[i] >= 0 && R[i] < len && R[i + 4] > 0) add("r" + [...R.slice(i, i + 5)].map((q) => q.toFixed(2)).join(), (R[i] + R[i + 1]) / 2, () => this.ramp(...R.slice(i, i + 5)));
      for (let i = 0; i < P.length; i += 4) if (P[i] >= 0 && P[i] < len && P[i + 2] > 0) add("p" + [...P.slice(i, i + 4)].map((q) => q.toFixed(2)).join(), P[i], () => this.pad(...P.slice(i, i + 4)));
      for (const g of old.values()) this.gims.remove(g), g.traverse((o) => o.geometry && o.geometry.dispose());
      this.gm = now;
    }
    // 描く準備(js/city.js の Warm)のための、見えない見本。初めて台が出てくるのは走り出してからなので、
    // これがないと、そのときに描き方が作られて、いっしゅん引っかかる
    sample() {
      this.smp();
      for (const o of [this.ramp(30, 34, -1, 1, 1), this.pad(36, 0, 1, 1)]) (o.visible = false), this.root.add(o);
    }
    ramp(s0, s1, d0, d1, h) {
      const T = this.THREE, N = 18, W = 6, V = new T.Vector3(), g = new T.Group(), top = [], uv = [], ix = [], sd = [], su = [], q = [];
      const y = (u) => h * (0.3 * u + 0.7 * u * u);
      for (let i = 0; i <= N; i++) for (let j = 0; j <= W; j++) { const u = i / N, p = this.at(s0 + (s1 - s0) * u, d0 + ((d1 - d0) * j) / W, y(u) + 0.004, V); top.push(p.x, p.y, p.z), uv.push(j / W, u); }
      for (let i = 0; i < N; i++) for (let j = 0; j < W; j++) { const a = i * (W + 1) + j, b = a + W + 1; ix.push(a, a + 1, b, b, a + 1, b + 1); }
      // 両わき・後ろの板
      const wall = (pts) => { for (let i = 0; i < pts.length - 1; i++) { const [a, ha, ua] = pts[i], [b, hb, ub] = pts[i + 1]; q.push([a, 0, ua, 0], [b, 0, ub, 0], [b, hb, ub, hb], [a, 0, ua, 0], [b, hb, ub, hb], [a, ha, ua, ha]); } };
      const L = s1 - s0;
      for (const d of [d0, d1]) wall([...Array(N + 1).keys()].map((i) => [[s0 + (L * i) / N, d], y(i / N) - 0.006, (L * i) / N]));
      wall([...Array(W + 1).keys()].map((j) => [[s1, d0 + ((d1 - d0) * j) / W], h - 0.006, ((d1 - d0) * j) / W]));
      for (const [[s, d], hh, u] of q) { const p = this.at(s, d, hh === 0 ? -0.06 : hh, V); sd.push(p.x, p.y, p.z), su.push(u * 0.9, hh * 1.2); }
      const mk = (p, t, i, m) => { const e = new T.BufferGeometry(); e.setAttribute("position", new T.Float32BufferAttribute(p, 3)), e.setAttribute("uv", new T.Float32BufferAttribute(t, 2)), i && e.setIndex(i), e.computeVertexNormals(); const o = new T.Mesh(e, m); (o.castShadow = o.receiveShadow = true), g.add(o); return o; };
      mk(top, uv, ix, this.mTop), mk(sd, su, null, this.mSide);
      return g;
    }
    pad(s, d, hl, hw) {
      const T = this.THREE, N = 8, V = new T.Vector3(), p = [], uv = [], sz = [], ix = [];
      for (let i = 0; i <= N; i++) for (let j = 0; j <= 4; j++) { const q = this.at(s - hl + (2 * hl * i) / N, d - hw + (hw * j) / 2, 0.02, V); p.push(q.x, q.y, q.z), uv.push(j / 4, i / N), sz.push(hw * 2, hl * 2); }
      for (let i = 0; i < N; i++) for (let j = 0; j < 4; j++) { const a = i * 5 + j, b = a + 5; ix.push(a, a + 1, b, b, a + 1, b + 1); }
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(p, 3)), g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2)), g.setAttribute("aS", new T.Float32BufferAttribute(sz, 2)), g.setIndex(ix), g.computeVertexNormals();
      const m = new T.Mesh(g, this.mPad);
      m.renderOrder = 2;
      return m;
    }
    // 柵: 走れる幅の外にも、まだ道や歩道がつづいている所(横の道の入口・交差点)を、柵で閉じる。s のまわりだけを並べる
    // open(x, z): そこは、道のつづきか
    fences(s, open) {
      this.smp();
      const T = this.THREE, S = this.S, M = (this.M4 ||= new T.Matrix4()), Q = new T.Quaternion(), Y = new T.Vector3(0, 1, 0), one = new T.Vector3(1, 1, 1), P = new T.Vector3(), a = new T.Vector3(), b = new T.Vector3(), red = new T.Color(0xc92415), wh = new T.Color(0xe9e6de), F = this.fence, A = this.arrow;
      let n = 0, m = 0;
      const i0 = Math.max(1, Math.floor(s - 50)), i1 = Math.min(this.nS - 3, Math.floor(s + 480));
      for (const sd of [-1, 1]) {
        let last = null, run = 0;
        for (let i = i0; i < i1 && n < F.instanceMatrix.count; i++) {
          const o = i * 19, e = S[o + 12] + (sd < 0 ? S[o + 15] : S[o + 16]), k = S[o + 13], X = S[o] + S[o + 6] * sd * (e + 0.9), Z = S[o + 2] + S[o + 8] * sd * (e + 0.9), X2 = S[o] + S[o + 6] * sd * (e + 1.7), Z2 = S[o + 2] + S[o + 8] * sd * (e + 1.7);
          if (!open(X, Z, i) || !open(X2, Z2, i)) { last = null, (run = 0); continue; }
          const d = sd * (e + 0.3);
          this.at(i, d, 0, P);
          if (last && P.distanceTo(last) < 1.14) continue;
          // 道の幅が変わる所では、柵も、ふちの線にそってななめに向ける
          const w = (j) => S[j * 19 + 12] + (sd < 0 ? S[j * 19 + 15] : S[j * 19 + 16]) - e, sl = Math.max(-0.8, Math.min(0.8, (w(i + 1) - w(i - 1)) / 2)) * 0.5 * sd;
          this.at(i - 0.5, d - sl, 0, a), this.at(i + 0.5, d + sl, 0, b);
          const yaw = Math.atan2(b.x - a.x, b.z - a.z);
          (last ||= new T.Vector3()).copy(P);
          F.setMatrixAt(n, M.compose(P, Q.setFromAxisAngle(Y, yaw), one)), F.setColorAt(n, run++ & 1 ? wh : red), n++;
          // 角の外側: 曲がる向きの矢印(板の表は、道のほう)
          if (k * sd < -0.012 && !(run & 1) && m < A.instanceMatrix.count) {
            const right = k > 0, f = Math.atan2(-S[o + 6] * sd - S[o + 3] * 0.9, -S[o + 8] * sd - S[o + 5] * 0.9); // 道の内側と、来るほうの間を向く
            A.setMatrixAt(m++, M.compose(P, Q.setFromAxisAngle(Y, f), new T.Vector3(right ? 1 : -1, 1, 1)));
          }
        }
      }
      (F.count = n), (A.count = m), (F.instanceMatrix.needsUpdate = A.instanceMatrix.needsUpdate = true), F.instanceColor && (F.instanceColor.needsUpdate = true), (this.fs = s);
    }
    dispose() { this.scene.remove(this.root), this.root.traverse((o) => o.geometry && o.geometry.dispose()); }
  };
})();
