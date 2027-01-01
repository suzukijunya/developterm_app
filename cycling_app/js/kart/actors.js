// チャリカート: 動く物を描く(選手・観客・自転車・アイテム・粒)。置き場所と骨の姿勢は C++(scene.cpp・pose.cpp)が決める
(() => {
  "use strict";
  const KT = (window.KT = window.KT || {});
  const G = KT.gl;
  const TX = { uPC: 16, uPN: 17, uPO: 18, uBones: 19 };
  // 人のモデル: 場所・髪や眼鏡の絵・大きさ
  const P = "assets/people/";
  const MODELS = [
    { d: "assets/rider/", f: "rider.glb" },
    { d: "assets/mechanic/", f: "mechanic.glb" },
    { d: "assets/clerk/", f: "clerk.glb", head: "head_color.webp", op: "hair.webp", up: true },
    ...["f02", "f05", "bf2", "bf3", "m03", "cf1", "cm1"].map((n) => ({ d: P + n + "/", f: "model.glb", mask: "mask.png", op: n[0] === "c" ? null : "opacity.webp", gl: n === "bf2" ? "glasses.webp" : null })),
  ];
  // 布の服(js/wear.js)を着る選手(rider.glb の人)の、服の色: ショーツ・うでカバー・手袋・靴下・くつ・ジャージの柄。ジャージと差し色は C++(scene.cpp の LOOKS)から来る
  const CLOTH = { 0: [0x16171a, 0xf2f2f2, 0x1b1c20, 0xf2f2f2, 0xf2f2f2, 2], 3: [0x16171a, 0x1b1c20, 0x1b1c20, 0xffc21a, 0x17181b, 5], 6: [0x16171a, 0x1b1c20, 0x1b1c20, 0xff6a1a, 0x17181b, 1] };
  const LOGO = [762 / 4096, 3702 / 3840, 400 / 4096, 68 / 3840]; // 看板の絵の中の「AMAAKARI GP」(tools/signs.py の band)
  const RIGS = [0, 2, 1, 0, 4, 5, 0, 7, 3, 4, 5, 6, 7, 8, 9]; // 0〜7 選手 / 8〜 観客
  const BONES = ["Pelvis", "Spine", "Spine1", "Spine2", "Neck", "Head", "L_Thigh", "R_Thigh", "L_Calf", "R_Calf", "L_Foot", "R_Foot", "L_Toe0", "R_Toe0", "L_UpperArm", "R_UpperArm", "L_Forearm", "R_Forearm", "L_Hand", "R_Hand"];

  const parseGlb = (buf) => {
    const dv = new DataView(buf), n = dv.getUint32(12, true), j = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, n))), b0 = 28 + n;
    const CT = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }, NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
    const acc = (i) => {
      const a = j.accessors[i], v = j.bufferViews[a.bufferView], T = CT[a.componentType], c = NC[a.type], off = b0 + (v.byteOffset || 0) + (a.byteOffset || 0), st = v.byteStride || c * T.BYTES_PER_ELEMENT;
      if (st === c * T.BYTES_PER_ELEMENT && off % T.BYTES_PER_ELEMENT === 0) return new T(buf, off, a.count * c);
      const o = new T(a.count * c), g = { 5121: "getUint8", 5123: "getUint16", 5125: "getUint32", 5126: "getFloat32" }[a.componentType];
      for (let k = 0; k < a.count; k++) for (let q = 0; q < c; q++) o[k * c + q] = dv[g](off + k * st + q * T.BYTES_PER_ELEMENT, true);
      return o;
    };
    return { j, acc };
  };

  // ---- GLSL ----
  const SKIN_VS = (S, g) => S.HEAD + S.GRID(g) + `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in uint aM; layout(location=3) in vec2 aUV; layout(location=4) in uvec4 aJ; layout(location=5) in vec4 aW;
layout(location=6) in vec4 iP; layout(location=7) in vec2 iR; layout(location=8) in vec4 iA; layout(location=9) in vec4 iB;
uniform sampler2D uBones; uniform vec4 uInfo; // x: 絵の番号 y: 髪の絵の番号 z: 1 なら選手
out vec3 P; out vec3 vN; out vec2 UV; flat out int M; out vec3 g0; out vec3 g1; flat out vec4 cA; flat out vec4 cB; out float AO; out vec3 Q; out vec3 QN;
void main(){
  Q=aP; QN=aN; int row=int(iR.x+.5); vec4 A=vec4(0),B=vec4(0),C=vec4(0);
  for(int k=0;k<4;k++){ float w=aW[k]; if(w<=0.) continue; int j=int(aJ[k])*3; A+=texelFetch(uBones,ivec2(j,row),0)*w; B+=texelFetch(uBones,ivec2(j+1,row),0)*w; C+=texelFetch(uBones,ivec2(j+2,row),0)*w; }
  vec3 p=vec3(dot(A,vec4(aP,1.)),dot(B,vec4(aP,1.)),dot(C,vec4(aP,1.))), n=vec3(dot(A.xyz,aN),dot(B.xyz,aN),dot(C.xyz,aN));
  float s=sin(iP.w),c=cos(iP.w); AO=mix(.55,1.,smoothstep(0.,.9,p.y)); if(uInfo.z>.5) AO=1.;
  P=vec3(c*p.x+s*p.z,p.y,c*p.z-s*p.x)*iR.y+iP.xyz; vN=normalize(vec3(c*n.x+s*n.z,n.y,c*n.z-s*n.x));
  UV=aUV; M=int(aM); cA=vec4(iA.rgb*iA.rgb,iA.a); cB=vec4(iB.rgb*iB.rgb,iB.a);
  grid(P+vN*.12+vec3(0,.1,0),g0,g1); gl_Position=uVP*vec4(P,1.);
}`;
  // 動く物に届く光・映り込みの共通の式
  const LIT = `
// カメラのすぐ前に来た選手の見え方(k: マイナスは、すかす量)。1つの画素を4つに分けた「おおい具合」で、なめらかに透かす
float clearK(float k){ if(k>=0.) return 1.; float n=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))); 
#ifdef LITE
  return n<-k?0.:1.;
#else
  float v=1.+k+(n-.5)*.24; return v<.05?0.:min(v,.98);
#endif
}
vec3 shade(vec3 P,vec3 N,vec3 n,vec3 V,vec3 alb,float rough,float f0,float wrap,float metal,vec3 a,vec3 b){
  vec3 E=irr(a,b,n)+uMisc.y*vec3(.55,.65,.95)*(.35+.65*max(n.y,0.)); vec3 c=alb*(1.-metal)*(E+dyn(P,n,wrap)+vec3(.036,.040,.052)*(.25+.75*max(dot(n,V),0.))); // 最後の項: 目の側からの弱い光(背中が黒くつぶれないように)
#ifndef LITE
  float nv=clamp(dot(n,V),.02,1.); vec3 F0=mix(vec3(f0),alb,metal), fr=F0+(max(vec3(1.-rough),F0)-F0)*pow(1.-nv,5.);
  vec3 r=reflect(-V,n); float occ=smoothstep(-.9,.1,r.y+.4);
  float al=wide(n,rough*rough); c+=probes(P,r,max(rough,sqrt(al)))*fr*mix(.45,1.,occ);
  float dl=length(b)*.45; vec3 ld=b*.45/max(dl,1e-3), h=normalize(ld+V); float ag=max(al,.03),nh=max(dot(n,h),0.),D=ag*ag/(PI*pow(nh*nh*(ag*ag-1.)+1.,2.));
  c+=E*min(D,14.)*fr*dl*.35; c+=dynSpec(P,n,V,al)*mix(vec3(1.),alb*6.,metal);
#endif
  return c;
}
`;
  const OUT = `
#ifndef LITE
  { vec4 F=fogAt(gl_FragCoord.xy*uRes.zw,dot(P-uEye.xyz,uCZ.xyz)); col=col*F.a+F.rgb; }
  O=vec4(enc(max(col,0.)),SHARP*see);
#else
  { if(uMisc.x<1.5&&dot(uPlane.xyz,P)+uPlane.w<-.03) discard; float d=length(P-uEye.xyz); O=vec4(min(col,vec3(60.)),d); }
#endif
`;
  // 自分の乗り手のジャージ: 体の場所(cm)から、色と柄を決める(ふちが、きれいな線になる)
  const KIT = `
uniform sampler2D uSign;
float edge(float d,float w){ return smoothstep(w,-w,d); }
vec4 kit(bool head){
  vec3 q=Q; float ax=abs(q.x), w=max(fwidth(q.y),fwidth(q.x))*.7+.03;
  float cl=q.y-(q.z>2.?149.2:152.)+max(0.,ax-7.)*.12, al=head?edge(cl,w):1.; // cl: えりの線からの高さ
  vec3 red=cA.rgb*.88+.004, ink=vec3(.012,.013,.019), wht=cB.rgb*.82+.006, txt=lum(cA.rgb)>.3?ink:vec3(.72,.74,.78); // red: 主の色 wht: 帯の色
  vec2 sh=vec2(21.,142.8), ad=vec2(37.8,-38.2)/53.74; vec2 a2=vec2(ax,q.y)-sh; float ta=dot(a2,ad), td=abs(dot(a2,vec2(ad.y,-ad.x)));
  bool arm=ta>1.5&&td<11.&&ax>20.&&q.y>70.;
  vec3 c;
  if(arm){ // 半そで → うでカバー → 手袋
    c=mix(red,wht,edge(20.5-ta,w)); c=mix(c,ink,edge(22.6-ta,w)); c=mix(c,wht,edge(abs(ta-49.)-.7,w)); c=mix(c,red*.8,edge(abs(ta-51.2)-.5,w)); c=mix(c,vec3(.02,.021,.026),edge(54.-ta,w));
  } else if(q.y>93.){ // 上着: ななめの切りかえ
    float s=q.y+q.x*(q.z>0.?-.55:.55); c=mix(red,wht,edge(s-119.5,w)); c=mix(c,ink,edge(s-117.6,w)); c=mix(c,red*.8,edge(abs(s-113.5)-.5,w));
    c=mix(c,ink,edge(15.2-ax,w)*step(q.y,133.)); c=mix(c,ink,edge(-cl-2.4,w));
    // 背中と胸の文字
    vec2 u=vec2((q.z>0.?q.x:-q.x)/27.+.5,(131.6-q.y)/5.6); if(u.x>0.&&u.x<1.&&u.y>0.&&u.y<1.&&abs(QN.z)>.35){ vec2 t=vec2(uLogo.x+u.x*uLogo.z,uLogo.y+u.y*uLogo.w); float k=smoothstep(.25,.7,lum(texture(uSign,t).rgb)*1.4); c=mix(c,txt,k*step(119.5,s+2.)); }
    float zip=edge(abs(q.x)-.35,w)*step(0.,q.z); c=mix(c,ink,zip*step(100.,q.y)*.8);
  } else { // 長いタイツ・くつ
    float lx=mix(11.7,8.8,clamp((q.y-10.)/80.,0.,1.)); c=mix(ink,red,edge(abs(ax-lx-5.4)-.45,w)*step(24.,q.y)*step(q.y,80.)*step(0.,QN.x*sign(q.x)));
    c=mix(c,vec3(.72,.74,.78),edge(abs(q.y-22.)-.7,w)); c=mix(c,vec3(.72,.74,.78),edge(q.y-9.6,w)); c=mix(c,red,edge(abs(q.y-5.2-q.z*.12)-.6,w)); c=mix(c,vec3(.02),edge(q.y-1.6,w));
  }
  c*=.92+.12*sin(q.y*18.)*sin(q.x*18.+q.z*18.)*smoothstep(.12,.03,w);
  return vec4(c,al);
}
`;
  const SKIN_FS = (S, g, o) => S.HEAD + (o.lite ? "#define LITE\n" : "") + `#define NPROBE ${o.nprobe}\n` + S.GRID(g) + S.OCC + S.DYN + (o.lite ? "" : S.FOG + S.PROBE) + LIT + `
uniform sampler2DArray uPC,uPN,uPO; uniform vec4 uInfo; uniform vec4 uMean; uniform vec4 uLogo;
in vec3 P; in vec3 vN; in vec2 UV; flat in int M; in vec3 g0; in vec3 g1; flat in vec4 cA; flat in vec4 cB; in float AO; in vec3 Q; in vec3 QN;
layout(location=0) out vec4 O;
${KIT}${Wear.RAIN}
void main(){
  vec3 V=uEye.xyz-P; float dist=length(V); V/=dist; vec3 N=normalize(vN); if(dot(N,V)<0.&&M>1) N=-N;
  float SHARP=uInfo.z; float see=clearK(uInfo.w*.5); if(see<=0.) discard; vec3 col; float ly=uInfo.x*2.+float(M==1?1:0);
  if(M>1){ // 髪の先・眼鏡
    vec4 t=texture(uPO,vec3(UV,M==2?uInfo.y:uInfo.y+1.)); 
#ifdef LITE
    if(t.a<.5) discard;
#else
    if(uInfo.z<.5){ if(t.a<.25+.4*hash12(gl_FragCoord.xy)) discard; } else { float w=max(fwidth(t.a),.02); t.a=clamp((t.a-.42)/w*.6+.5,0.,1.); if(t.a<.02) discard; SHARP=t.a; }
#endif
    col=shade(P,N,N,V,t.rgb,M==2?.42:.1,.045,.3,0.,g0,g1);
  } else {
    vec3 alb=texture(uPC,vec3(UV,ly)).rgb; vec4 b=vec4(.5,.5,0.,0.); vec3 n=N;
#ifndef LITE
    b=texture(uPN,vec3(UV,ly));
    vec3 dx=dFdx(P),dy=dFdy(P); vec2 tx=dFdx(UV),ty=dFdy(UV); vec3 p2=cross(dy,N),p1=cross(N,dx),T=p2*tx.x+p1*ty.x,B=-(p2*tx.y+p1*ty.y); float im=inversesqrt(max(max(dot(T,T),dot(B,B)),1e-20));
    vec2 q=b.xy*2.-1.; n=normalize(N+(T*q.x+B*q.y)*im*1.25);
#endif
    float hair=M==1?b.z:0., skin=1.-(M==1?b.z:max(b.z,b.w)); float lm=lum(alb);
    skin*=smoothstep(.015,.10,alb.r-alb.b)*smoothstep(.02,.08,lm);
    if(M==0){ // 服の色をぬりかえる(しわの陰は、そのまま)
      alb=mix(alb,cA.rgb*clamp(lm/uMean.x,.30,1.9),b.z*cA.a); alb=mix(alb,cB.rgb*clamp(lm/uMean.y,.30,1.9),b.w*cB.a);
    }
    float kit_=0.; if(uInfo.x<.5&&uMean.z<.5){ vec4 k=kit(M==1); kit_=k.a; alb=mix(alb,k.rgb,k.a); skin*=1.-k.a; hair*=1.-k.a; }
    float cloth=(1.-skin)*(1.-hair), rough=mix(.66,.40,skin); rough=mix(rough,.52,hair);
    // 雨にぬれた肩・髪は、少し暗くつやが出る。布は、ぬれ方にむらがあって、水の玉がのる
    float wet=smoothstep(.1,.8,N.y)*.8; alb*=1.-.22*wet*(1.-skin); rough-=.16*wet*(1.-cloth*.6)*(1.-hair*.4);
#ifndef LITE
    if(cloth>.3){ vec3 wq=vec3(Q.x,-Q.z,Q.y); wwPx=clamp(max(length(dFdx(Q)),length(dFdy(Q)))*.75,.004,3.); float k=wet*wwPatch(wq)*cloth, h=0.; alb*=1.-.16*k; rough+=.08*wet*cloth-.16*k; wwDrop(h,rough,wq,N.y*1.1-.1); n=normalize(n+wwBump(P,N,h*.0098)-N); }
#endif
    float nv=clamp(dot(n,V),0.,1.);
    col=shade(P,N,n,V,alb,rough,mix(.04,.028,cloth),mix(.12,.38,skin),0.,g0,g1);
    vec3 E=irr(g0,g1,n);
    col+=E*alb*pow(1.-nv,3.)*mix(1.3,.5,skin);                       // 布の毛羽・ふちの光
    col+=skin*vec3(.30,.07,.035)*alb*(g0*.6)*pow(1.-nv,2.);          // 肌にしみこむ赤み
    col*=AO;
    if(uInfo.w>0.){ vec3 ir=.5+.5*cos(6.28318*(vec3(0.,.33,.67)+Q.y*.011-uEye.w*1.5)); col=col*mix(vec3(1.),.4+ir*1.5,uInfo.w*.7)+ir*uInfo.w*(.10+1.9*pow(1.-nv,2.4)); }
  }
` + OUT + `}`;

  // 布の服: 右ひざが上の形と、左ひざが上の形を、こぐ向きに合わせて混ぜてから、体と同じ骨で動かす
  const WEAR_VS = (S, g) => S.HEAD + S.GRID(g) + `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aD; layout(location=2) in vec3 aN; layout(location=3) in vec3 aM; layout(location=4) in uvec4 aJ; layout(location=5) in vec4 aW;
layout(location=6) in vec4 iP; layout(location=7) in vec2 iR; layout(location=8) in vec4 iA; layout(location=9) in vec4 iB; layout(location=10) in vec3 aQ; layout(location=11) in vec4 aX;
uniform sampler2D uBones;
out vec3 P; out vec3 vN; out vec3 Q; out vec3 X; flat out int M; out vec3 g0; out vec3 g1; flat out vec4 cA; flat out vec4 cB;
${Wear.VS_K}
mat4 bone(int j,int row){ vec4 a=texelFetch(uBones,ivec2(j*3,row),0),b=texelFetch(uBones,ivec2(j*3+1,row),0),c=texelFetch(uBones,ivec2(j*3+2,row),0); return mat4(a.x,b.x,c.x,0.,-a.z,-b.z,-c.z,0.,a.y,b.y,c.y,0.,a.w,b.w,c.w,1.); }
void main(){
  int row=int(iR.x+.5); float t=wearK(bone(7,row),bone(9,row),bone(32,row)); vec4 q=vec4(aP+aD*t,1.),A=vec4(0),B=vec4(0),C=vec4(0); vec3 m=mix(aN,aM,t);
  for(int k=0;k<4;k++){ float w=aW[k]; if(w<=0.) continue; int j=int(aJ[k])*3; A+=texelFetch(uBones,ivec2(j,row),0)*w; B+=texelFetch(uBones,ivec2(j+1,row),0)*w; C+=texelFetch(uBones,ivec2(j+2,row),0)*w; }
  vec3 p=vec3(dot(A,q),dot(B,q),dot(C,q)), n=vec3(dot(A.xyz,m),dot(B.xyz,m),dot(C.xyz,m)); float s=sin(iP.w),c=cos(iP.w);
  P=vec3(c*p.x+s*p.z,p.y,c*p.z-s*p.x)*iR.y+iP.xyz; vN=normalize(vec3(c*n.x+s*n.z,n.y,c*n.z-s*n.x)); Q=aQ; X=aX.yzw; M=int(aX.x+.5); cA=vec4(iA.rgb*iA.rgb,iA.a); cB=vec4(iB.rgb*iB.rgb,iB.a);
  grid(P+vN*.12+vec3(0,.1,0),g0,g1); gl_Position=uVP*vec4(P,1.);
}`;
  const WEAR_FS = (S, g, o) => S.HEAD + (o.lite ? "#define LITE\n" : "") + `#define NPROBE ${o.nprobe}\n` + S.GRID(g) + S.OCC + S.DYN + (o.lite ? "" : S.FOG + S.PROBE) + LIT + `
uniform sampler2D uSign; uniform vec4 uInfo; uniform vec4 uLogo; uniform vec3 uWC[7]; uniform float uWD;
in vec3 P; in vec3 vN; in vec3 Q; in vec3 X; flat in int M; in vec3 g0; in vec3 g1; flat in vec4 cA; flat in vec4 cB;
layout(location=0) out vec4 O;
${Wear.GLSL}${Wear.KIT}
void main(){
  vec3 V=uEye.xyz-P; float dist=length(V); V/=dist; bool fr=gl_FrontFacing; vec3 N=normalize(vN)*(fr?1.:-1.);
  float SHARP=uInfo.z, see=clearK(uInfo.w*.5); if(see<=0.) discard;
  wwPx=clamp(max(length(dFdx(Q)),length(dFdy(Q)))*.75,.004,3.);
  vec3 C[7]=uWC; C[0]=cA.rgb*.88+.004; C[1]=cB.rgb*.82+.006; vec3 kc=M<4?wwKit(Q,M,uWD,C[0],C[1]):vec3(0.);
  if(M<1){ vec2 u=vec2((Q.y<0.?Q.x:-sign(Q.x)*wwCut(Q).w)/23.+.5,(abs(uWD-1.)<.5?131.4:140.6)/4.8-Q.z/4.8); // 胸と背中の文字(胸の帯がある柄は、帯の中)
    if(u.x>0.&&u.x<1.&&u.y>0.&&u.y<1.) kc=mix(kc,lum(kc)>.2?vec3(.012,.013,.019):vec3(.72,.74,.78),smoothstep(.25,.7,lum(textureLod(uSign,uLogo.xy+u*uLogo.zw,log2(max(wwPx*17.,1.))).rgb)*1.4)); }
  Wr w=wear(Q,M,X.x,X.z,kc,M<4?mix(kc,vec3(.16),.35):C[1]*.3+.03,C);
  vec3 n=N; float wet=smoothstep(.1,.8,N.y)*.8*(M>8?.3:1.), ao=X.y*(fr?1.:.4), rgh=w.r+.06-.12*wet; // 雨にぬれた肩や背中は、少し暗くつやが出る
#ifndef LITE
  if(M<8){ float k=wet*wwPatch(Q); w.c*=1.-.16*k; rgh+=.10*wet-.16*k; } wwDrop(w.h,rgh,Q,N.y*1.1-.1); n=wwBump(P,N,w.h*.0098);
#endif
  float nv=clamp(dot(n,V),0.,1.); vec3 alb=w.c*(1.-.22*wet)*(fr?1.:.5), col=shade(P,N,n,V,alb,clamp(rgh,.1,1.),.04,.12,w.m,g0,g1);
  col=(col+irr(g0,g1,n)*alb*pow(1.-nv,3.)*1.3*w.s)*mix(1.,ao,.8);
  if(uInfo.w>0.){ vec3 ir=.5+.5*cos(6.28318*(vec3(0.,.33,.67)+Q.z*.011-uEye.w*1.5)); col=col*mix(vec3(1.),.4+ir*1.5,uInfo.w*.7)+ir*uInfo.w*(.10+1.9*pow(1.-nv,2.4)); }
` + OUT + `}`;

  const PART_VS = (S, g) => S.HEAD + S.GRID(g) + `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in uint aM; layout(location=3) in vec2 aUV; layout(location=5) in vec4 aC;
layout(location=6) in vec4 i0; layout(location=7) in vec4 i1; layout(location=8) in vec4 i2; layout(location=9) in vec4 iA; layout(location=10) in vec4 iB; layout(location=11) in vec4 iG;
out vec3 P; out vec3 vN; out vec3 Q; out vec2 UV; flat out int M; out vec4 C; out vec3 g0; out vec3 g1; flat out vec3 cA; flat out vec3 cB; flat out vec4 gl;
void main(){
  vec4 p=vec4(aP,1.); P=vec3(dot(i0,p),dot(i1,p),dot(i2,p)); vN=normalize(vec3(dot(i0.xyz,aN),dot(i1.xyz,aN),dot(i2.xyz,aN))); Q=aP; UV=aUV/256.; M=int(aM); C=aC;
  cA=iA.rgb*iA.rgb; cB=iB.rgb*iB.rgb; gl=iG; grid(P+vN*.1+vec3(0,.12,0),g0,g1); gl_Position=uVP*vec4(P,1.);
}`;
  // ぬれた面についた水の玉
  const BEAD = `
vec3 beads(vec3 q,vec3 N,float k,out float on){
  vec3 a=abs(N); vec2 u=a.y>max(a.x,a.z)?q.xz:a.x>a.z?q.yz:q.xy; vec3 t0=a.y>max(a.x,a.z)?vec3(1,0,0):a.x>a.z?vec3(0,1,0):vec3(1,0,0), t1=a.y>max(a.x,a.z)?vec3(0,0,1):a.x>a.z?vec3(0,0,1):vec3(0,1,0);
  vec3 r=vec3(0); on=0.;
  for(int i=0;i<2;i++){ vec2 p=u*(i==0?95.:170.)+float(i)*7.3, c=floor(p), f=fract(p)-.5; vec2 h=hash22(c+float(i)*31.); float R=.12+.30*h.x*h.x; if(h.y<.35) continue; vec2 d=f-(h-.5)*.35; float l=length(d)/R; if(l<1.){ r+=(t0*d.x+t1*d.y)/R*.75; on=max(on,1.-l*l*.4); } }
  return r*k;
}
`;
  const PART_FS = (S, g, o) => S.HEAD + (o.lite ? "#define LITE\n" : "") + `#define NPROBE ${o.nprobe}\n` + S.GRID(g) + S.OCC + S.DYN + (o.lite ? "" : S.FOG + S.PROBE + BEAD) + LIT + `
in vec3 P; in vec3 vN; in vec3 Q; in vec2 UV; flat in int M; in vec4 C; in vec3 g0; in vec3 g1; flat in vec3 cA; flat in vec3 cB; flat in vec4 gl; uniform float uSharp;
layout(location=0) out vec4 O;
void main(){
  vec3 V=uEye.xyz-P; float dist=length(V); V/=dist; vec3 N=normalize(vN); if(dot(N,V)<0.) N=-N;
  vec3 col,alb=C.rgb*C.rgb,n=N,em=vec3(0); float rough=mix(.08,.8,C.a),metal=0.,f0=.045; float SHARP=uSharp;
  float see=clearK(gl.w); if(see<=0.) discard;
  float bead=0.;
  if(M==35){ em=alb*C.a*C.a*60.; alb=vec3(.02); }
  else if(M==46){ em=gl.rgb*C.a; alb=vec3(.02); rough=.2; }
  else if(M==44||M==45){ alb=M==44?cA:cB; bead=1.; 
#ifndef LITE
    float fl=hash12(floor(Q.xy*900.)+floor(Q.z*900.)); alb*=1.+.35*(fl-.5)*smoothstep(6.,1.5,dist);
#endif
  }
  else if(M==47){ vec2 w=UV*vec2(230.,210.); float s=step(.5,fract((floor(w.x)+floor(w.y))*.25)); alb=vec3(mix(.008,.026,s*smoothstep(.02,.005,fwidth(UV.x)*4.)+.3)); bead=.8; f0=.05; }
  else if(M==48){ metal=1.; rough=.16; em=alb*step(C.a,.5)*.75; }
  else if(M==49){ rough=.62; f0=.035; bead=.35; }
#ifndef LITE
  if(bead>0.){ float k=smoothstep(7.,2.,dist)*smoothstep(-.35,.25,N.y+.25)*bead; if(k>.01){ float on; vec3 b=beads(Q,N,k*.9,on); n=normalize(N+b); rough=mix(rough,.03,step(.01,on)*k); alb*=1.-.15*step(.01,on)*k; } }
#endif
  col=shade(P,N,n,V,alb,rough,f0,0.,metal,g0,g1)+em;
  if(gl.w>0.&&M!=46){ vec3 ir=.5+.5*cos(6.28318*(vec3(0.,.33,.67)+Q.y*1.1-uEye.w*1.5)); col=col*mix(vec3(1.),.4+ir*1.5,gl.w*.7)+ir*gl.w*(.08+1.6*pow(1.-clamp(dot(n,V),0.,1.),2.4)); }
` + OUT + `}`;
  // すける物: カプセル・泡・ビニールがさ・回るスポーク・光の輪
  const CLEAR_FS = (S, g, o) => S.HEAD + `#define NPROBE ${o.nprobe}\n` + S.GRID(g) + S.OCC + S.DYN + S.FOG + S.PROBE + BEAD + `
in vec3 P; in vec3 vN; in vec3 Q; in vec2 UV; flat in int M; in vec4 C; in vec3 g0; in vec3 g1; flat in vec3 cA; flat in vec3 cB; flat in vec4 gl;
layout(location=0) out vec4 O;
void main(){
  vec3 V=uEye.xyz-P; float dist=length(V); V/=dist; vec3 N=normalize(vN); if(dot(N,V)<0.) N=-N; float nv=clamp(dot(N,V),0.,1.); vec3 c; float a;
  vec4 F=fogAt(gl_FragCoord.xy*uRes.zw,dot(P-uEye.xyz,uCZ.xyz));
  if(M==51){ float r=length(Q.yz); vec3 E=irr(g0,g1,N)+dyn(P,N,.2); a=(.10+.09*sin(atan(Q.y,Q.z)*20.))*gl.w*smoothstep(.02,.05,r)*mix(1.6,.7,smoothstep(.03,.26,r)); c=(alb_(C.rgb)*E*.9+probes(P,reflect(-V,N),.3)*.35)*a; }
  else if(M==46){ float e=1.-abs(Q.y)/.42; a=0.; c=gl.rgb*e*e*F.a; }
  else {
    float on; vec3 n=normalize(N+beads(Q,N,smoothstep(9.,2.,dist)*(C.a<.5?.9:.0),on)); float fr=.05+.95*pow(1.-clamp(dot(n,V),0.,1.),4.5);
    vec3 R=probes(P,reflect(-V,n),.04)+dynSpec(P,n,V,wide(n,.02));
    if(C.a<.5){ float rib=smoothstep(.02,.0,abs(fract(atan(Q.x,Q.z)/6.28318*8.+.5)-.5)*length(Q.xz)*.8); vec3 E=irr(g0,g1,N)+g0*.5; a=mix(.10,.55,rib)+.25*pow(1.-nv,2.); c=E*vec3(.85,.92,1.)*a*.55+R*fr; a+=fr*.5; }
    else { vec3 ir=.5+.5*cos(6.28318*(vec3(0.,.33,.67)+nv*1.3+Q.y*.6+uEye.w*.15)); float rim=pow(1.-nv,2.2); c=R*mix(vec3(fr),ir*fr*1.6,.6)+(ir*.55+.25)*rim*(.5+lum(g0))*1.1*gl.w+gl.rgb*(.25+rim*2.); a=(.05+.42*rim)*gl.w; }
  }
  O=vec4(enc(max(c,0.)*F.a+F.rgb*a),clamp(a,0.,1.));
}`.replace("alb_(C.rgb)", "(C.rgb*C.rgb)");

  const DOT_VS = (S, g) => S.HEAD + S.GRID(g) + S.DYN + `
layout(location=0) in vec4 iP; layout(location=1) in vec4 iV; layout(location=2) in vec4 iC; uniform vec4 uCam;
out vec2 q; out vec4 c; flat out int T; flat out float sd;
void main(){
  T=int(iV.w+.5); vec2 k=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.; q=k; vec3 p=iP.xyz; float s=iP.w; sd=fract(float(gl_InstanceID)*.618);
  vec3 X=normalize(uCX.xyz),Y=normalize(uCY.xyz),w;
  if(T<2){ // 速さの向きに伸びる(しぶき・火花)
    vec3 v=(iV.xyz-uCam.xyz)*uCam.w*(T==1?1.5:1.); vec3 e=normalize(p-uEye.xyz); vec3 d=v-e*dot(v,e); float l=length(d); vec3 u=l>1e-4?d/l:Y,sx=normalize(cross(u,e)); float h=max(s*.5,l*.5+s*.4); w=p+u*k.y*h+sx*k.x*s*.5; c=vec4(iC.rgb,iC.a*min(1.,s*2.2/h+.25)); }
  else if(T==3){ float t=uEye.w*(5.+4.*sd)+sd*40.; vec3 a=vec3(cos(t),sin(t*.7)*.6,sin(t)),b=normalize(cross(a,vec3(.3,1.,.2))); w=p+(a*k.x+b*k.y*.62)*s*.6; c=iC; }
  else { w=p+(X*k.x+Y*k.y)*s; c=iC; }
  vec3 a,b; grid(p,a,b); vec3 L=a*(1.+.4*dot(b,normalize(p-uEye.xyz)))+vec3(.02,.025,.035); L+=dyn(p,normalize(uEye.xyz-p),1.)*.8;
  if(T==0||T==2||T==3||T==5) c.rgb*=L;
  float z=dot(p-uEye.xyz,uCZ.xyz); c.a*=smoothstep(.25,1.1,z);
  gl_Position=uVP*vec4(w,1.);
}`;
  const DOT_FS = (S) => S.HEAD + S.FOG + `
in vec2 q; in vec4 c; flat in int T; flat in float sd; layout(location=0) out vec4 O;
void main(){
  float r=dot(q,q),a=c.a; vec3 e;
  if(T==0){ float s=smoothstep(1.,.2,abs(q.x))*smoothstep(1.,.35,abs(q.y)); float hl=smoothstep(.5,.0,length(q-vec2(-.25,.3))); e=c.rgb*(.9+2.2*hl); a*=s*.62; O=vec4(enc(e)*a,a*.55); }
  else if(T==1){ float s=smoothstep(1.,.0,abs(q.x))*smoothstep(1.,.2,abs(q.y)); e=(c.rgb*c.rgb*4.2+vec3(.10))*s*a; O=vec4(enc(e),clamp(max(e.r,max(e.g,e.b))*1.4,0.,1.)*.85); }
  else if(T==2){ float s=exp(-r*3.)*smoothstep(1.,.5,r); a*=s*(.7+.6*vnoise(q*2.5+sd*50.)); O=vec4(enc(c.rgb*1.1)*a,a*.8); }
  else if(T==3){ float s=gl_FrontFacing?1.:.6; O=vec4(enc(c.rgb*s*1.1+c.rgb*.05)*a,a); }
  else if(T==4){ float s=exp(-r*4.5)*smoothstep(1.,.4,r); e=c.rgb*s*a*1.1; O=vec4(enc(e),clamp(max(e.r,max(e.g,e.b))*.9,0.,1.)*.6); }
  else { float l=sqrt(r); if(l>1.) discard; float rim=smoothstep(.62,.98,l)*smoothstep(1.,.96,l), hl=smoothstep(.22,.05,length(q-vec2(-.38,.42))); vec3 ir=.5+.5*cos(6.28*(vec3(0,.33,.67)+l+sd)); a*=.10+.75*rim+hl; O=vec4(enc(c.rgb*(.6+ir*.7+hl*3.))*a,a*.7); }
}`;

  class Actors {
    constructor(R) {
      (this.R = R), (this.gl = R.gl), (this.core = R.core), R.layers.push(this);
      this.cloth = !!window.Wear && innerWidth >= 900 && !matchMedia("(pointer: coarse)").matches; // スマホは、服を描いた体のまま(軽くする)
    }
    u8(p, n) { return new Uint8Array(this.core.x.memory.buffer, p, n); }
    f32(k, n) { return new Float32Array(this.core.x.memory.buffer, this.core.x.kt_ptr(k), n); }
    compile(np) {
      const gl = this.gl, S = KT.glsl, g = KT.GRID, q = { nprobe: np }, l = { nprobe: np, lite: true }, P_ = (n, v, f) => G.program(gl, v, f, n);
      this.pg = { skin: P_("skin", SKIN_VS(S, g), SKIN_FS(S, g, q)), skinL: P_("skinL", SKIN_VS(S, g), SKIN_FS(S, g, l)), part: P_("part", PART_VS(S, g), PART_FS(S, g, q)), partL: P_("partL", PART_VS(S, g), PART_FS(S, g, l)), clear: P_("clear", PART_VS(S, g), CLEAR_FS(S, g, q)), dot: P_("dot", DOT_VS(S, g), DOT_FS(S)) };
      if (this.cloth) (this.pg.wear = P_("wear", WEAR_VS(S, g), WEAR_FS(S, g, q))), (this.pg.wearL = P_("wearL", WEAR_VS(S, g), WEAR_FS(S, g, l)));
    }
    async load(progress = () => {}) {
      const gl = this.gl, x = this.core.x, ver = this.R.ver, N = 1024, nm = MODELS.length;
      const lv = 11, mk = (f, n, s = N, l = lv) => { const t = G.tex(gl, gl.TEXTURE_2D_ARRAY, s, s, n, f, gl.LINEAR, gl.CLAMP_TO_EDGE, l); if (this.R.aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, this.R.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4); return t; };
      gl.activeTexture(gl.TEXTURE15);
      this.tC = mk(gl.SRGB8_ALPHA8, nm * 2), this.tN = mk(gl.RGBA8, nm * 2, 512, 10);
      let no = 0;
      for (const m of MODELS) (m.oi = no), (no += (m.op ? 1 : 0) + (m.gl ? 1 : 0));
      this.tO = mk(gl.SRGB8_ALPHA8, no);
      const bmp = async (u, s) => { const r = await fetch(u + ver); if (!r.ok) throw new Error(u + " " + r.status); return createImageBitmap(await r.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none", resizeWidth: s, resizeHeight: s, resizeQuality: "high" }); };
      const cv = document.createElement("canvas"); cv.width = cv.height = 512;
      const cx = cv.getContext("2d", { willReadFrequently: true });
      const px = (im, sx, sw, s = 512) => { cx.clearRect(0, 0, s, s), cx.drawImage(im, sx, 0, sw, im.height, 0, 0, s, s); return cx.getImageData(0, 0, s, s).data; };
      const put = (t, i, im) => { gl.activeTexture(gl.TEXTURE15), gl.bindTexture(gl.TEXTURE_2D_ARRAY, t), gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false), gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, im.width, im.height, 1, gl.RGBA, gl.UNSIGNED_BYTE, im); };
      let done = 0;
      const one = async (m, k) => {
        const [buf, bc, hc, bn, hn, mk_, op, gs] = await Promise.all([fetch(m.d + m.f + ver).then((r) => { if (!r.ok) throw new Error(m.d + m.f + " " + r.status); return r.arrayBuffer(); }), bmp(m.d + "body_color.jpg", N), bmp(m.d + (m.head || "head_color.jpg"), N), bmp(m.d + "body_normal.jpg", 512), bmp(m.d + "head_normal.jpg", 512), m.mask ? fetch(m.d + m.mask + ver).then((r) => r.blob()).then((b) => createImageBitmap(b, { colorSpaceConversion: "none" })) : null, m.op ? bmp(m.d + m.op, N) : null, m.gl ? bmp(m.d + m.gl, N) : null]);
        put(this.tC, k * 2, bc), put(this.tC, k * 2 + 1, hc);
        if (op) put(this.tO, m.oi, op);
        if (gs) put(this.tO, m.oi + 1, gs);
        // でこぼこの絵の空いている所に、服と髪の塗り分けを入れる
        m.mean = [0.2, 0.2];
        for (let h = 0; h < 2; h++) {
          const n = px(h ? hn : bn, 0, 512).slice(), q = mk_ ? px(mk_, h ? mk_.width / 2 : 0, mk_.width / 2).slice() : null;
          for (let i = 0; i < n.length; i += 4) (n[i + 2] = q ? q[i] : 0), (n[i + 3] = q && !h ? q[i + 1] : 0);
          if (q && !h) {
            const c = px(bc, 0, N), s = [0, 0], w = [1e-6, 1e-6];
            for (let i = 0; i < c.length; i += 16) { const l = (c[i] / 255) ** 2.2 * 0.3 + (c[i + 1] / 255) ** 2.2 * 0.5 + (c[i + 2] / 255) ** 2.2 * 0.2; for (let e = 0; e < 2; e++) if (q[i + e] > 128) (s[e] += l), w[e]++; }
            m.mean = [Math.max(0.01, s[0] / w[0]), Math.max(0.01, s[1] / w[1])];
          }
          gl.activeTexture(gl.TEXTURE15), gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tN), gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, k * 2 + h, 512, 512, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(n.buffer));
        }
        for (const i of [bc, hc, bn, hn, mk_, op, gs]) i?.close?.();
        const g = parseGlb(buf), wd = k || !this.cloth ? null : await Wear.load();
        if (wd) this.wear(m, g, wd);
        this.mesh(m, g);
        progress(++done / nm);
      };
      await Promise.all(MODELS.map(one));
      for (const t of [this.tC, this.tN, this.tO]) gl.activeTexture(gl.TEXTURE15), gl.bindTexture(gl.TEXTURE_2D_ARRAY, t), gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
      RIGS.forEach((mi, r) => this.rig(r, MODELS[mi]));
      this.parts();
      const nj = x.kt_num(104), rows = 8 + (x.kt_num(105) - 8) * x.kt_num(106);
      this.bw = nj * 3, this.bh = rows;
      this.tB = G.tex(gl, gl.TEXTURE_2D, this.bw, this.bh, 0, gl.RGBA32F, gl.NEAREST, gl.CLAMP_TO_EDGE);
      gl.bindTexture(gl.TEXTURE_2D, null);
      this.vbI = gl.createBuffer(), this.vbC = gl.createBuffer(), this.vbP = gl.createBuffer();
      this.vaoP = this.partVao(), this.vaoD = gl.createVertexArray();
      gl.bindVertexArray(this.vaoD), gl.bindBuffer(gl.ARRAY_BUFFER, this.vbP);
      for (let i = 0; i < 3; i++) gl.enableVertexAttribArray(i), gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, i * 16), gl.vertexAttribDivisor(i, 1);
      gl.bindVertexArray(null);
    }
    // 布の服: 服に隠れる体を切り落とし(Wear.skin)、服の点の並びを作る
    wear(m, g, d) {
      const gl = this.gl, { j, acc } = g, prs = j.meshes.flatMap((q) => q.primitives), A = prs[0].attributes, N = { position: ["POSITION", 3], normal: ["NORMAL", 3], uv: ["TEXCOORD_0", 2], joints: ["JOINTS_0", 4], weights: ["WEIGHTS_0", 4] }, at = {};
      for (const k in N) at[k] = { a: acc(A[N[k][0]]), n: N[k][1] };
      if (at.position.a.length !== d.nb * 3 || prs.some((q) => q.attributes.POSITION !== A.POSITION)) return; // ちがうモデルなら、何もしない
      const r = Wear.skin(d, at, prs.map((q) => acc(q.indices))), sub = new Map(prs.map((q, i) => [q.indices, r.lists[i]]));
      for (const k in N) sub.set(A[N[k][0]], r.at[k]);
      g.acc = (i) => sub.get(i) || acc(i);
      // 服: 場所(右ひざが上)・左ひざが上との差・2つの向き・骨・重み・型紙の場所・[部品, ふちからの距離, かげ, 伸び]。y が上・z が前にそろえる
      const n = d.nv, K = 1 / d.K, b = new ArrayBuffer(n * 68), f = new Float32Array(b), i8 = new Int8Array(b), u8 = new Uint8Array(b);
      for (let i = 0; i < n; i++) {
        const o = i * 17, q = i * 68, e = i * 3, D = (c) => (d.b[e + c] - d.a[e + c]) * K;
        (f[o] = d.a[e] * K), (f[o + 1] = d.a[e + 2] * K), (f[o + 2] = -d.a[e + 1] * K), (f[o + 3] = D(0)), (f[o + 4] = D(2)), (f[o + 5] = -D(1));
        [d.n0, d.n1].forEach((v, c) => [v[e], v[e + 2], -v[e + 1]].forEach((w, k) => (i8[q + 24 + c * 4 + k] = Math.round(w * 127))));
        for (let k = 0; k < 4; k++) (u8[q + 32 + k] = d.j[i * 4 + k]), (u8[q + 36 + k] = d.w[i * 4 + k]);
        for (let k = 0; k < 3; k++) f[o + 10 + k] = d.q[e + k] * K;
        (f[o + 13] = d.x[i * 4]), (f[o + 14] = d.x[i * 4 + 1] / 20), (f[o + 15] = d.x[i * 4 + 2] / 255), (f[o + 16] = d.x[i * 4 + 3] / 200 + 0.5);
      }
      const v = (m.wvao = gl.createVertexArray());
      gl.bindVertexArray(v), gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()), gl.bufferData(gl.ARRAY_BUFFER, b, gl.STATIC_DRAW), gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()), gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, d.ix, gl.STATIC_DRAW);
      for (const [i, c, t, nm, o] of [[0, 3, gl.FLOAT, false, 0], [1, 3, gl.FLOAT, false, 12], [2, 3, gl.BYTE, true, 24], [3, 3, gl.BYTE, true, 28], [5, 4, gl.UNSIGNED_BYTE, true, 36], [10, 3, gl.FLOAT, false, 40], [11, 4, gl.FLOAT, false, 52]]) gl.enableVertexAttribArray(i), gl.vertexAttribPointer(i, c, t, nm, 68, o);
      gl.enableVertexAttribArray(4), gl.vertexAttribIPointer(4, 4, gl.UNSIGNED_BYTE, 68, 32);
      for (let i = 6; i < 10; i++) gl.enableVertexAttribArray(i), gl.vertexAttribDivisor(i, 1);
      gl.bindVertexArray(null);
      m.wn = d.ni;
    }
    // 人の形: 材質ごとの三角形を、1つの頂点の並びにまとめる
    mesh(m, { j, acc }) {
      const gl = this.gl, mat = (n) => (/opacity/.test(n) ? 2 : /glasses/.test(n) ? 3 : /head/.test(n) ? 1 : 0);
      const solid = [], soft = [], V = [];
      let nv = 0;
      // もとのモデルは z が上・-y が前。y が上・z が前・cm にそろえる
      const ib = acc(j.skins[0].inverseBindMatrices), nb = ib.length / 16, un = Math.max(...Array.from({ length: nb }, (_, i) => Math.hypot(ib[i * 16 + 12], ib[i * 16 + 13], ib[i * 16 + 14]))) < 10 ? 100 : 1;
      const seen = new Map();
      for (const me of j.meshes) for (const pr of me.primitives) {
        const at = pr.attributes, k = mat(j.materials[pr.material].name), key = [at.POSITION, k].join("_");
        if (!seen.has(key)) {
          const p = acc(at.POSITION), n = acc(at.NORMAL), u = acc(at.TEXCOORD_0), J = acc(at.JOINTS_0), W = acc(at.WEIGHTS_0), c = p.length / 3, b = new ArrayBuffer(c * 32), f = new Float32Array(b), i8 = new Int8Array(b), u8 = new Uint8Array(b);
          for (let i = 0; i < c; i++) {
            const o = i * 8, q = i * 32;
            (f[o] = p[i * 3] * un), (f[o + 1] = p[i * 3 + 2] * un), (f[o + 2] = -p[i * 3 + 1] * un);
            [n[i * 3], n[i * 3 + 2], -n[i * 3 + 1]].forEach((v, e) => (i8[q + 12 + e] = Math.max(-127, Math.min(127, Math.round(v * 127)))));
            u8[q + 15] = k;
            (f[o + 4] = u[i * 2]), (f[o + 5] = m.up ? u[i * 2 + 1] : 1 - u[i * 2 + 1]); // 絵の上下は、整備士(clerk)だけが元のまま
            const w = [0, 1, 2, 3].map((e) => W[i * 4 + e]), s = w[0] + w[1] + w[2] + w[3] || 1;
            let left = 255, big = 0;
            for (let e = 0; e < 4; e++) { const v = Math.round((w[e] / s) * 255); (u8[q + 24 + e] = J[i * 4 + e]), (u8[q + 28 + e] = v), (left -= v); if (w[e] > w[big]) big = e; }
            u8[q + 28 + big] += left;
          }
          V.push(new Uint8Array(b)), seen.set(key, nv), (nv += c);
        }
        const o = seen.get(key), ix = acc(pr.indices), t = k > 1 ? soft : solid;
        for (let i = 0; i < ix.length; i++) t.push(ix[i] + o);
      }
      const vb = new Uint8Array(nv * 32);
      let o = 0;
      for (const v of V) vb.set(v, o), (o += v.length);
      m.vb = gl.createBuffer(), gl.bindBuffer(gl.ARRAY_BUFFER, m.vb), gl.bufferData(gl.ARRAY_BUFFER, vb, gl.STATIC_DRAW);
      m.vao = gl.createVertexArray(), gl.bindVertexArray(m.vao);
      m.ib = gl.createBuffer(), gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ib), gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, Uint16Array.from(solid.concat(soft)), gl.STATIC_DRAW);
      const a = (i, n, t, nm, of) => (gl.enableVertexAttribArray(i), gl.vertexAttribPointer(i, n, t, nm, 32, of));
      a(0, 3, gl.FLOAT, false, 0), a(1, 3, gl.BYTE, true, 12), a(3, 2, gl.FLOAT, false, 16), a(5, 4, gl.UNSIGNED_BYTE, true, 28);
      gl.enableVertexAttribArray(2), gl.vertexAttribIPointer(2, 1, gl.UNSIGNED_BYTE, 32, 15), gl.enableVertexAttribArray(4), gl.vertexAttribIPointer(4, 4, gl.UNSIGNED_BYTE, 32, 24);
      for (let i = 6; i < 10; i++) gl.enableVertexAttribArray(i), gl.vertexAttribDivisor(i, 1);
      gl.bindVertexArray(null);
      m.solid = solid.length, m.soft = soft.length;
      // 骨
      const sk = j.skins[0], par = new Map();
      j.nodes.forEach((n, i) => (n.children || []).forEach((c) => par.set(c, i)));
      const at = new Map(sk.joints.map((n, i) => [n, i]));
      m.names = sk.joints.map((i) => (j.nodes[i].name || "").replace(/[ _]+/g, "_").replace(/^Bip\d+_/, ""));
      m.par = sk.joints.map((n) => { let p = par.get(n); while (p !== undefined && !at.has(p)) p = par.get(p); return p === undefined ? -1 : at.get(p); });
      // 骨のもとの向きは、行列の列ごとに (x, y, z) → (x, z, -y)
      m.ibm = ib.slice();
      for (let i = 0; i < nb; i++) { const o = i * 16; for (let e = 0; e < 3; e++) { const y = ib[o + 4 + e], z = ib[o + 8 + e]; (m.ibm[o + 4 + e] = z), (m.ibm[o + 8 + e] = -y), (m.ibm[o + 12 + e] = ib[o + 12 + e] * un); } }
    }
    rig(r, m) {
      const x = this.core.x, nj = x.kt_num(104), b = this.f32(19, 2 + nj + BONES.length + 30 + nj * 12), n = m.names.length, id = (s) => m.names.indexOf(s);
      (b[0] = n), (b[1] = m === MODELS[0] ? 0.0098 : 0.0097);
      for (let i = 0; i < n; i++) b[2 + i] = m.par[i];
      BONES.forEach((s, i) => { const k = id(s); if (k < 0) throw new Error("骨がありません: " + m.d + " " + s); b[2 + nj + i] = k; });
      let o = 2 + nj + BONES.length;
      for (const s of ["L", "R"]) for (let f = 0; f < 5; f++) for (let k = 0; k < 3; k++) b[o++] = id(`${s}_Finger${f}${k || ""}`);
      for (let i = 0; i < n; i++) for (let c = 0; c < 4; c++) for (let e = 0; e < 3; e++) b[o++] = m.ibm[i * 16 + c * 4 + e];
      x.kt_rig(r);
    }
    parts() {
      const gl = this.gl, x = this.core.x, nv = x.kt_num(20), ni = x.kt_num(21), n = x.kt_num(22);
      this.pvb = gl.createBuffer(), gl.bindBuffer(gl.ARRAY_BUFFER, this.pvb), gl.bufferData(gl.ARRAY_BUFFER, this.u8(x.kt_ptr(20), nv * 28), gl.STATIC_DRAW);
      this.pib = gl.createBuffer(), gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.pib), gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.u8(x.kt_ptr(21), ni * 4), gl.STATIC_DRAW), gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
      this.rng = new Int32Array(x.memory.buffer, x.kt_ptr(22), n * 2).slice();
    }
    partVao() {
      const gl = this.gl, v = gl.createVertexArray();
      gl.bindVertexArray(v), gl.bindBuffer(gl.ARRAY_BUFFER, this.pvb), gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.pib);
      const a = (i, n, t, nm, o) => (gl.enableVertexAttribArray(i), gl.vertexAttribPointer(i, n, t, nm, 28, o));
      a(0, 3, gl.FLOAT, false, 0), a(1, 3, gl.BYTE, true, 12), a(3, 2, gl.SHORT, false, 16), a(5, 4, gl.UNSIGNED_BYTE, true, 24), gl.enableVertexAttribArray(2), gl.vertexAttribIPointer(2, 1, gl.UNSIGNED_BYTE, 28, 15);
      for (let i = 6; i < 12; i++) gl.enableVertexAttribArray(i), gl.vertexAttribDivisor(i, 1);
      gl.bindVertexArray(null);
      return v;
    }
    finish(TU, pp, pd) {
      const gl = this.gl;
      for (const k in this.pg) { const p = G.finish(gl, this.pg[k], { ...TU, ...TX }); gl.useProgram(p.p); if (p.u.uPP) gl.uniform4fv(p.u.uPP, pp), gl.uniform4fv(p.u.uPD, pd); if (p.u.uLogo) gl.uniform4f(p.u.uLogo, ...LOGO); }
      const b = (n, t, g) => (gl.activeTexture(gl.TEXTURE0 + TX[n]), gl.bindTexture(g, t));
      b("uPC", this.tC, gl.TEXTURE_2D_ARRAY), b("uPN", this.tN, gl.TEXTURE_2D_ARRAY), b("uPO", this.tO, gl.TEXTURE_2D_ARRAY), b("uBones", this.tB, gl.TEXTURE_2D);
    }
    // C++ が計算した1コマぶんを、GPU へ送る
    sync() {
      const gl = this.gl, x = this.core.x, m = x.memory.buffer, ni = x.kt_num(33), nd = x.kt_num(34), nc = x.kt_num(35), nq = x.kt_num(36), np = x.kt_num(37);
      gl.activeTexture(gl.TEXTURE0 + TX.uBones), gl.bindTexture(gl.TEXTURE_2D, this.tB), gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.bw, this.bh, gl.RGBA, gl.FLOAT, this.f32(38, this.bw * this.bh * 4));
      const up = (b, p, n) => { gl.bindBuffer(gl.ARRAY_BUFFER, b), gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(m, p, n), gl.STREAM_DRAW); };
      if (ni) up(this.vbI, x.kt_ptr(33), ni * 72);
      if (nc) up(this.vbC, x.kt_ptr(35), nc * 32);
      if (np) up(this.vbP, x.kt_ptr(37), np * 48);
      (this.dr = new Int32Array(m, x.kt_ptr(34), nd * 3).slice()), (this.cd = new Int32Array(m, x.kt_ptr(36), nq * 4).slice()), (this.nSolid = x.kt_num(103)), (this.np = np);
      // 選手の1人ずつは、骨の行の番号 = 選手の番号。無敵の光の強さを引くのに使う
      (this.rc = new Float32Array(m, x.kt_ptr(31), 128).slice()), (this.cr = Array.from({ length: Math.min(nc, 400) }, (_, i) => new Float32Array(m, x.kt_ptr(35) + i * 32 + 16, 1)[0]));
    }
    drawParts(p, a, b) {
      const gl = this.gl;
      gl.useProgram(p.p), gl.bindVertexArray(this.vaoP), gl.bindBuffer(gl.ARRAY_BUFFER, this.vbI);
      for (let i = a; i < b; i++) {
        const id = this.dr[i * 3], f = this.dr[i * 3 + 1] * 72, n = this.dr[i * 3 + 2];
        for (let k = 0; k < 3; k++) gl.vertexAttribPointer(6 + k, 4, gl.FLOAT, false, 72, f + k * 16);
        gl.vertexAttribPointer(9, 4, gl.UNSIGNED_BYTE, true, 72, f + 48), gl.vertexAttribPointer(10, 4, gl.UNSIGNED_BYTE, true, 72, f + 52), gl.vertexAttribPointer(11, 4, gl.FLOAT, false, 72, f + 56);
        gl.drawElementsInstanced(gl.TRIANGLES, this.rng[id * 2 + 1], gl.UNSIGNED_INT, this.rng[id * 2] * 4, n);
      }
      gl.bindVertexArray(null);
    }
    drawSkins(p, mirror) {
      const gl = this.gl;
      gl.useProgram(p.p);
      for (let soft = 0; soft < 2; soft++) {
        if (soft) gl.disable(gl.CULL_FACE);
        for (let i = 0; i < this.cd.length; i += 4) {
          const r = this.cd[i], f = this.cd[i + 1] * 32, n = mirror ? this.cd[i + 2] : this.cd[i + 3], m = MODELS[RIGS[r]], c = soft ? m.soft : m.solid;
          if (!n || !c) continue;
          const a2c = r < 8 && !mirror && (soft || this.rc[this.cr[this.cd[i + 1]] * 16 + 12] < 0);
          if (a2c) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
          gl.uniform4f(p.u.uInfo, RIGS[r], m.oi, r < 8 ? 1 : 0, r < 8 ? Math.min(1, this.rc[this.cr[this.cd[i + 1]] * 16 + 12] * 2) : 0) /* 無敵の光(+)・カメラに近すぎる選手をすかす量(-) */, gl.uniform4f(p.u.uMean, m.mean[0], m.mean[1], m.wn ? 1 : 0, 0);
          gl.bindVertexArray(m.vao), gl.bindBuffer(gl.ARRAY_BUFFER, this.vbC);
          gl.vertexAttribPointer(6, 4, gl.FLOAT, false, 32, f), gl.vertexAttribPointer(7, 2, gl.FLOAT, false, 32, f + 16), gl.vertexAttribPointer(8, 4, gl.UNSIGNED_BYTE, true, 32, f + 24), gl.vertexAttribPointer(9, 4, gl.UNSIGNED_BYTE, true, 32, f + 28);
          gl.drawElementsInstanced(gl.TRIANGLES, c, gl.UNSIGNED_SHORT, soft ? m.solid * 2 : 0, n);
          if (a2c) gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
        }
      }
      gl.bindVertexArray(null);
    }
    // 布の服(選手の1人ずつ。裏も描く)
    drawWear(p, mirror) {
      const gl = this.gl, m = MODELS[0], lin = (h) => [16, 8, 0].map((b) => (((h >> b) & 255) / 255) ** 2 * 0.86 + 0.004);
      if (!p || !m.wn) return;
      gl.useProgram(p.p), gl.bindVertexArray(m.wvao), gl.bindBuffer(gl.ARRAY_BUFFER, this.vbC), gl.disable(gl.CULL_FACE);
      for (let i = 0; i < this.cd.length; i += 4) {
        const r = this.cd[i], c = r < 8 && CLOTH[r], f = this.cd[i + 1] * 32, n = mirror ? this.cd[i + 2] : this.cd[i + 3];
        if (!n || !c) continue;
        const k = this.rc[this.cr[this.cd[i + 1]] * 16 + 12], a2c = !mirror && k < 0;
        if (a2c) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
        gl.uniform4f(p.u.uInfo, 0, 0, 1, Math.min(1, k * 2)), gl.uniform1f(p.u.uWD, c[5]), gl.uniform3fv(p.u.uWC, [0, 0, 0, 0, 0, 0, ...c.slice(0, 5).flatMap(lin)]);
        gl.vertexAttribPointer(6, 4, gl.FLOAT, false, 32, f), gl.vertexAttribPointer(7, 2, gl.FLOAT, false, 32, f + 16), gl.vertexAttribPointer(8, 4, gl.UNSIGNED_BYTE, true, 32, f + 24), gl.vertexAttribPointer(9, 4, gl.UNSIGNED_BYTE, true, 32, f + 28);
        gl.drawElementsInstanced(gl.TRIANGLES, m.wn, gl.UNSIGNED_SHORT, 0, n);
        if (a2c) gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      }
      gl.bindVertexArray(null);
    }
    draw(R, pass) {
      if (!this.cd) return;
      const gl = this.gl, mir = pass === "mirror";
      gl.enable(gl.DEPTH_TEST), gl.depthFunc(gl.LEQUAL), gl.depthMask(true), gl.disable(gl.BLEND), gl.enable(gl.CULL_FACE), gl.cullFace(gl.BACK), gl.frontFace(mir ? gl.CW : gl.CCW);
      this.drawSkins(mir ? this.pg.skinL : this.pg.skin, mir);
      this.drawWear(mir ? this.pg.wearL : this.pg.wear, mir);
      gl.disable(gl.CULL_FACE);
      const p = mir ? this.pg.partL : this.pg.part;
      gl.useProgram(p.p);
      if (p.u.uSharp) gl.uniform1f(p.u.uSharp, 1);
      let dim = false; // だれかを透かしているときだけ、おおい具合を使う
      for (let i = 1; i < 8 && !mir; i++) dim ||= this.rc[i * 16 + 12] < 0;
      if (dim) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      this.drawParts(p, 0, this.nSolid), gl.frontFace(gl.CCW);
      if (dim) gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    }
    drawT(R) {
      if (!this.cd) return;
      const gl = this.gl, p = this.pg.dot, v = this.cam || [0, 0, 0, 1 / 60];
      gl.disable(gl.CULL_FACE);
      this.drawParts(this.pg.clear, this.nSolid, this.dr.length / 3);
      if (this.np) gl.useProgram(p.p), gl.uniform4f(p.u.uCam, v[0], v[1], v[2], v[3]), gl.bindVertexArray(this.vaoD), gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.np), gl.bindVertexArray(null);
    }
  }
  KT.Actors = Actors;
})();
