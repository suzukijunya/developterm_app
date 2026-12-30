// チャリカート: 画面を描く GLSL。材質の番号は kart/src/mesh.h の Mat と同じ
(() => {
  "use strict";
  const KT = (window.KT = window.KT || {});
  const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler2DArray; precision highp sampler3D; precision highp usampler2D;
#define PI 3.14159265
#define NB 8
#define NL 14
layout(std140) uniform Frame {
  mat4 uVP;      // カメラ
  mat4 uMir;     // 路面にうつした世界のカメラ
  vec4 uEye;     // 目の位置 / 時間
  vec4 uPlane;   // 映り込みの面(法線, 距離)
  vec4 uRes;     // 幅 高さ 1/幅 1/高さ
  vec4 uMisc;    // x: 0 ふつう 1 映り込み 2 まわりの玉 / y: 稲光 / z: 雨の強さ / w: 霧の濃さ
  vec4 uCX, uCY, uCZ; // カメラの右(画角こみ)・上(画角こみ)・前
  vec4 uFogP;    // 霧の近い端・遠い端・枚数・-
  vec4 uBike[NB];   // 自転車の足もと(影)。w = 向き
  vec4 uBikeH[NB];  // x: 地面からの高さ
  vec4 uLP[NL];  // 動く明かり: 場所と届く距離
  vec4 uLC[NL];  // 色 / 0 なら全方向、ちがえば円すいの内側の cos
  vec4 uLD[NL];  // 円すいの向き / 外側の cos
};
float hash12(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec2 hash22(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }
float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash12(i),hash12(i+vec2(1,0)),f.x),mix(hash12(i+vec2(0,1)),hash12(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ return vnoise(p)*.5+vnoise(p*2.03+17.1)*.27+vnoise(p*4.1+5.3)*.15+vnoise(p*8.3+31.)*.08; }
float lum(vec3 c){ return dot(c,vec3(.3,.5,.2)); }
// 明るい所のふちも、なめらかに混ざるように、たたんで書き、あとで戻す
vec3 enc(vec3 c){ return c/(1.+max(c.r,max(c.g,c.b))); }
vec3 sky(vec3 d){
  float q=exp(-max(0.,d.y)*4.);
  vec3 c=vec3(.024,.034,.058)+vec3(.070,.048,.066)*q;
  vec2 u=d.xz/(max(d.y,.03)+.22);
  float n=fbm(u*1.6+uEye.w*.012)*.7+fbm(u*4.3-uEye.w*.02)*.3;
  c*=.62+.95*n*n+.2*n;
  return c+uMisc.y*vec3(.5,.6,.9)*(.35+n*1.5);
}
`;
  // 3D の光の格子
  const GRID = (g) => `
uniform sampler3D uG0,uG1;
const vec3 GO=vec3(${g.x.toFixed(3)},${g.y.toFixed(3)},${g.z.toFixed(3)}), GD=vec3(${g.dx.toFixed(3)},${g.dy.toFixed(3)},${g.dx.toFixed(3)}), GN=vec3(${g.nx}.,${g.ny}.,${g.nz}.);
void grid(vec3 p,out vec3 a,out vec3 b){ vec3 q=((p-GO)/GD+.5)/GN; a=texture(uG0,q.xzy).rgb; b=texture(uG1,q.xzy).xyz*6.-3.; }
vec3 irr(vec3 a,vec3 b,vec3 n){ return a*max(.12,1.+.6667*dot(b,n)); }
`;
  const OCC = `
uniform sampler2D uOcc; // 上から見た高さ(雨がどこまで入るか)
const vec4 OB=vec4(-190.,-200.,390.,390.); const vec2 OY=vec2(60.,-12.);
float occH(vec2 p){ vec2 q=(p-OB.xy)/OB.zw; return mix(OY.x,OY.y,texture(uOcc,q).r); }
float openSky(vec3 p){ float s=0.; for(int i=0;i<4;i++){ vec2 o=vec2(i&1,i>>1)-.5; s+=smoothstep(.75,.15,occH(p.xz+o*.5)-p.y); } return s*.25; }
`;
  const FOG = `
uniform sampler2D uFog;
const vec2 FT=vec2(8.,8.);
vec4 fogAt(vec2 uv,float z){
  float n=uFogP.z, k=clamp(log2(max(z,uFogP.x)/uFogP.x)/log2(uFogP.y/uFogP.x),0.,1.)*n-1.;
  vec2 ts=vec2(textureSize(uFog,0))/FT, h=.5/ts; uv=clamp(uv,h,1.-h);
  float a=clamp(floor(k),0.,n-1.), b=min(a+1.,n-1.), f=clamp(k-a,0.,1.);
  vec4 A=texture(uFog,(vec2(mod(a,FT.x),floor(a/FT.x))+uv)/FT), B=texture(uFog,(vec2(mod(b,FT.x),floor(b/FT.x))+uv)/FT);
  if(k<0.) A=mix(vec4(0,0,0,1),A,clamp(k+1.,0.,1.)),B=A;
  return mix(A,B,f);
}
`;
  const DYN = `
vec3 dyn(vec3 p,vec3 n,float wrap){
  vec3 s=vec3(0);
  for(int i=0;i<NL;i++){
    vec4 q=uLP[i]; if(q.w<=0.) continue;
    vec3 d=q.xyz-p; float r2=dot(d,d); if(r2>q.w*q.w) continue;
    float at=1.-r2/(q.w*q.w); at*=at; vec3 l=d*inversesqrt(r2);
    float c=max((dot(n,l)+wrap)/(1.+wrap),0.);
    if(uLC[i].w>0.) c*=smoothstep(uLD[i].w,uLC[i].w,dot(-l,uLD[i].xyz));
    s+=uLC[i].rgb*(at*c/(r2+.25));
  }
  return s;
}
vec3 dynSpec(vec3 p,vec3 n,vec3 v,float a){
  vec3 s=vec3(0); float a2=max(a*a,2e-4);
  for(int i=0;i<NL;i++){
    vec4 q=uLP[i]; if(q.w<=0.) continue;
    vec3 d=q.xyz-p; float r2=dot(d,d); if(r2>q.w*q.w) continue;
    float at=1.-r2/(q.w*q.w); at*=at; vec3 l=d*inversesqrt(r2),h=normalize(l+v);
    float nh=max(dot(n,h),0.),nl=max(dot(n,l),0.),D=a2/(PI*pow(nh*nh*(a2-1.)+1.,2.));
    if(uLC[i].w>0.) nl*=smoothstep(uLD[i].w,uLC[i].w,dot(-l,uLD[i].xyz));
    s+=uLC[i].rgb*(at*nl*min(D,60.)*.25/(r2+.25));
  }
  return s;
}
`;
  // まわりの玉(八面体に開いた絵)からの映り込み
  const PROBE = `
uniform sampler2DArray uProbe; uniform sampler2D uPIdx; uniform vec4 uPP[NPROBE]; uniform vec4 uPD[NPROBE];
vec2 octa(vec3 d){ d/=abs(d.x)+abs(d.y)+abs(d.z); vec2 q=d.y>=0.?d.xz:(1.-abs(d.zx))*vec2(d.x>=0.?1.:-1.,d.z>=0.?1.:-1.); return q*.5+.5; }
// でこぼこの向きが、となりの点とちがうほど、つやを広げる(1点ごとに「光る・光らない」に分かれて、白い点が散らばるのを防ぐ)。a: 粗さの2乗
float wide(vec3 n,float a){ vec3 x=dFdx(n),y=dFdy(n); return sqrt(min(a*a+min(.3183*(dot(x,x)+dot(y,y)),.18),1.)); }
vec3 probe1(int i,vec3 p,vec3 r,float rough){
  vec3 c=uPP[i].xyz; vec4 D=uPD[i]; // D.xy: 道の右の向き / z,w: 左右の壁までの距離
  vec3 q=p-c; float a=dot(q.xz,D.xy), b=dot(r.xz,D.xy);
  float t=b>1e-4?(D.w-a)/b:b<-1e-4?(-D.z-a)/b:1e3; t=t<0.?60.:t;
  float ty=r.y>1e-4?(uPP[i].w-c.y-q.y)/r.y:r.y<-1e-4?(-2.4-q.y)/r.y:1e3; ty=ty<0.?60.:ty;
  vec3 h=q+r*min(min(t,ty),140.);
  vec2 u=octa(normalize(h)); float L=clamp(sqrt(rough)*7.5-1.2,0.,5.);
  u=clamp(u,.004,.996);
  return textureLod(uProbe,vec3(u,float(i)),L).rgb;
}
vec3 probes(vec3 p,vec3 r,float rough){
  vec4 k=texelFetch(uPIdx,ivec2(clamp((p.xz-OB.xy)/OB.zw,0.,.999)*vec2(textureSize(uPIdx,0))),0)*255.;
  bool hi=p.y>6.; int a=int((hi?k.z:k.x)+.5), b=int((hi?k.w:k.y)+.5);
  float da=distance(p.xz,uPP[a].xz), db=distance(p.xz,uPP[b].xz), w=clamp(.5+(da-db)*.09,0.,1.);
  vec3 c=probe1(a,p,r,rough); if(w>.02&&a!=b) c=mix(c,probe1(b,p,r,rough),w);
  return c;
}
`;

  const WORLD_VS = (g) => HEAD + GRID(g) + `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in uint aM; layout(location=3) in vec2 aUV; layout(location=4) in vec2 aL; layout(location=5) in vec4 aC;
out vec3 P; out vec3 vN; flat out int M; out vec2 UV; out vec3 LM; out vec4 C; out vec3 g0; out vec3 g1;
uniform vec2 uLMS; uniform vec2 uSGN;
void main(){
  P=aP; vN=aN; M=int(aM); C=aC;
  UV=(M==36||M==37)?aUV*.25/uSGN:aUV/256.;
  bool pr=aL.x>65534.; LM=vec3(aL/16./uLMS,pr?1.:0.);
  if(pr) grid(aP+aN*.35,g0,g1); else g0=vec3(0),g1=vec3(0);
  gl_Position=uVP*vec4(aP,1.);
  if(M==39||M==43||M==37) gl_Position.z-=6e-6*gl_Position.w;
}`;

  // 世界(建物・道・水)。LITE は映り込みとまわりの玉に使う軽い物
  const WORLD_FS = (g, o) => HEAD + (o.lite ? "#define LITE\n" : "") + `#define NPROBE ${o.nprobe}\n` + GRID(g) + OCC + DYN + (o.lite ? "" : FOG + PROBE) + `
in vec3 P; in vec3 vN; flat in int M; in vec2 UV; in vec3 LM; in vec4 C; in vec3 g0; in vec3 g1;
uniform sampler2DArray uA,uB; uniform sampler2D uSign,uLM,uLMD; uniform float uTM[16]; uniform vec2 uSGN;
#ifndef LITE
uniform sampler2D uR0,uR1,uR2; uniform sampler2DArray uRip;
#endif
layout(location=0) out vec4 O;
float LQ(float a){ return a*a*60.; }
#ifndef LITE
// 雨つぶの波紋(2つの大きさを重ねる)
vec2 ripple(vec2 p){
  float t=uEye.w*1.25*32., f=floor(t); vec2 r=vec2(0);
  for(int i=0;i<2;i++){ float k=i==0?.62:.41, o=float(i)*11.; vec2 q=p*k+float(i)*.37;
    r+=mix(texture(uRip,vec3(q,mod(f+o,32.))).rg,texture(uRip,vec3(q,mod(f+o+1.,32.))).rg,t-f)*2.-1.; }
  return r*uMisc.z;
}
// 路面の平らな映り込み。面から外れた所や、波うつ所は、光の先を計算して合わせる
vec3 planar(vec3 p,vec3 n,vec3 v,float rough,out float ok){
  float h=dot(uPlane.xyz,p)+uPlane.w; ok=1.-smoothstep(.9,2.0,abs(h));
  vec3 r=reflect(-v,n); r.y=max(r.y,.015);
  float dp=length(p-uEye.xyz);
  vec4 q=uMir*vec4(p+r*9.,1.); vec2 u=q.xy/q.w*.5+.5;
  float z=textureLod(uR0,clamp(u,.002,.998),0.).a, D=clamp(z-dp,.6,60.);
  q=uMir*vec4(p+r*D,1.); u=clamp(q.xy/q.w*.5+.5,.002,.998);
  float e=rough*smoothstep(.2,5.,D);
  vec3 a=textureLod(uR0,u,clamp(e*22.,0.,2.5)).rgb;
  if(e>.045){ vec3 b=textureLod(uR1,u,0.).rgb; a=mix(a,b,smoothstep(.045,.17,e)); if(e>.17){ vec3 c=textureLod(uR2,u,0.).rgb; a=mix(a,c,smoothstep(.17,.42,e)); } }
  return a;
}
// 窓の奥の部屋(面は1枚で、奥行きは計算)
vec3 room(vec2 uv,vec3 t,float L,vec3 tint,float seed){
  const float RW=4.0; float dp=3.4+2.6*fract(seed*7.31);
  float id=floor(uv.x/RW); vec2 q=vec2(uv.x-id*RW,uv.y); float h1=hash12(vec2(id+seed*91.,seed*37.)), h2=hash12(vec2(id*3.1+7.,seed*53.));
  const float FH=2.75;
  vec3 tt=vec3(t.x>0.?(RW-q.x)/t.x:-q.x/min(t.x,-1e-4), t.y>0.?(FH-q.y)/t.y:-q.y/min(t.y,-1e-4), dp/max(t.z,1e-3));
  float m=min(tt.x,min(tt.y,tt.z)); vec3 p=vec3(q,0.)+t*m;
  vec3 wall=mix(vec3(.80,.76,.70),vec3(.62,.68,.72),h1); vec3 c;
  // 部屋の中の明るさ: 天井の明かりから離れるほど暗い
  vec2 lp=vec2(RW*.5,dp*.5); float fall=1./(1.+.28*dot(p.xz-lp,p.xz-lp)+.16*pow(FH-p.y,2.));
  if(m==tt.y&&t.y>0.){ vec2 k=abs(vec2(p.x-RW*.5,mod(p.z,2.4)-1.2)); float s=step(k.x,1.0)*step(k.y,.14); c=wall*.5*fall+s*vec3(3.4); }
  else if(m==tt.y){ c=mix(vec3(.30,.24,.19),vec3(.36,.38,.40),h2)*fall*(.8+.2*step(.5,fract(p.z*1.4))); }
  else { c=wall*fall; vec2 k=m==tt.x?p.zy:p.xy;
    // 棚・机・絵・戸
    float n=hash12(floor(k*vec2(1.1,1.6))+id*7.+seed*19.); float b=step(.55,n)*step(k.y,1.1+h2*1.1);
    vec2 f=fract(k*vec2(1.1,1.6)); b*=step(.04,f.x)*step(.05,f.y);
    vec3 kc=mix(vec3(.42,.26,.16),mix(vec3(.75,.72,.66),vec3(.2,.3,.42),fract(n*13.)),fract(n*5.)); c=mix(c,kc*fall*(.6+.5*f.y),b*.9);
    if(h1>.55){ vec2 r=abs(k-vec2(1.5+h2,1.75)); if(r.x<.42&&r.y<.3) c=mix(vec3(.85,.4,.3),vec3(.3,.6,.7),h2)*fall*.8; }
  }
  // 人の影
  if(h2>.62){ float zz=.9+h1*1.6; vec3 s=vec3(q,0.)+t*(zz/max(t.z,1e-3)); vec2 e=s.xy-vec2(.9+h1*2.2,0.); float hd=length((e-vec2(0.,1.58))*vec2(1.,.82))-.115, bd=max(abs(e.x)-.21+.05*smoothstep(1.2,1.5,e.y),e.y-1.42); if(zz<m*t.z&&min(hd,bd)<0.) c=mix(vec3(.10,.09,.10),vec3(.32,.2,.18),h1)*fall*1.2; }
  c*=tint*L;
  // カーテン・ブラインド
  float cu=fract(seed*3.7+id*.37);
  if(cu>.72){ float s=.35+.65*step(.45,fract(uv.y*11.)); c=mix(c,tint*L*.42*(.75+.25*s),.86*s); }
  else if(cu>.5){ float e=min(q.x,RW-q.x), w=.55+.5*h1; float f=.72+.28*sin(uv.x*38.+sin(uv.x*9.)*1.4); if(e<w) c=tint*L*.36*f*mix(vec3(1.,.92,.8),vec3(.8,.9,1.),h2); }
  return c;
}
#endif
void main(){
  vec3 V=uEye.xyz-P; float dist=length(V); V/=dist;
  vec3 N=normalize(vN);
  vec3 E,Ld; // E: その面に届く光 / Ld: 光の来るおもな向き
  if(LM.z>.5){ E=irr(g0,g1,N); Ld=g1*.45; }
  else { E=texture(uLM,LM.xy).rgb; Ld=texture(uLMD,LM.xy).xyz*2.-1.; }
  E+=uMisc.y*vec3(.55,.65,.95)*(.35+.65*max(N.y,0.));
  vec3 col=vec3(0), alb=vec3(0), em=vec3(0); float rough=.6,f0=.04,ao=1.; vec3 n=N; bool spec=true, road=false; float wet=0.,pud=0.;
  // 道の映り込みと、つやに使う向き。でこぼこを周りの数点とならしたもの(1点ごとの向きで映すと、4K でも等倍でも、白と黒の点でざらつく)。粒の感じは gr(明るさのむら)で出す
  vec3 nr=N; bool rs=false; float gr=1.;
  bool asph=M==0||M==15||M==39;
  if(M<16||M==39){
    float tm=uTM[M==39?0:M]; vec2 uv=(M==39?P.xz:UV)/tm; float ly=float(M==39?0:M);
    vec4 a=texture(uA,vec3(uv,ly)), b=vec4(.5,.5,.7,1.);
#ifndef LITE
    b=texture(uB,vec3(uv,ly));
    if(asph){ // くり返しが見えないように、向きと大きさを変えて混ぜる
      vec2 u2=mat2(.8,.6,-.6,.8)*uv*.77+.31; float k=smoothstep(.35,.65,vnoise(P.xz*.35));
      a=mix(a,texture(uA,vec3(u2,ly)),k); b=mix(b,texture(uB,vec3(u2,ly)),k);
    }
#endif
    alb=a.rgb*C.rgb; rough=b.z; ao=b.w;
    road=N.y>.6&&(asph||M==1||M==12||M==13);
#ifndef LITE
    // 面の細かいでこぼこ
    vec3 dx=dFdx(P),dy=dFdy(P); vec2 tx=dFdx(uv),ty=dFdy(uv);
    vec3 p2=cross(dy,N),p1=cross(N,dx),T=p2*tx.x+p1*ty.x,B=p2*tx.y+p1*ty.y; float im=inversesqrt(max(max(dot(T,T),dot(B,B)),1e-12));
    float fk=1.-smoothstep(22.,70.,dist)*.8; vec2 nm=(b.xy*2.-1.)*fk, nb=nm;
    if(road){
      rs=true;
      if(asph) nb=(texture(uB,vec3(mat2(.825,.565,-.565,.825)*uv,ly),2.4).xy+texture(uB,vec3(mat2(.878,-.479,.479,.878)*uv*1.31+.37,ly),2.4).xy-1.)*fk*.42; // 2枚を別々の向きに回して重ねる(1枚だと、絵の画素の格子が見える)
      else nb=(texture(uB,vec3(uv,ly),1.8).xy*2.-1.)*fk*.8;
    }
    wet=road?C.a:.25;
    float open_=1.;
    if(road||N.y>.4) { open_=openSky(P+N*.05); }
    if(M==39) wet=1.;
    if(road){
      float big=fbm(P.xz*.22), w1=wet*mix(.32,1.,open_);
      if(asph){
        // わだち・補修のあと・油のしみ
        float ln=abs(UV.x)-3.6, tr=exp(-pow((abs(ln)-.72)*2.1,2.)); if(M==39) tr=0.;
        float pat=smoothstep(.60,.62,vnoise(P.xz*vec2(.11,.16)+40.))*.28; alb*=1.-pat*.45; alb*=1.-tr*.16;
        alb*=.86+.34*vnoise(P.xz*.7);
      }
      pud=smoothstep(.47,.66,big+(.5-a.a)*.13+(asph?exp(-pow((abs(abs(UV.x)-3.6)-.72)*2.4,2.))*.05:0.))*smoothstep(.35,.9,w1);
      if(M==12) pud*=.35;
      float dry=mix(rough,rough*.55,w1);
      rough=mix(mix(dry,M==12?.10:.20,w1),.022,pud); f0=mix(.035,.025,pud);
      nm*=mix(1.,.55,w1)*(1.-pud); nb*=mix(1.,.55,w1)*(1.-pud); gr=mix(1.,.45+1.1*a.a,w1*(1.-pud)); ao=mix(ao,1.,pud);
      alb*=mix(1.,.60,w1)*mix(1.,.72,pud);
      wet=w1;
    }
    n=normalize(N+(T*nm.x+B*nm.y)*im*1.15); nr=normalize(N+(T*nb.x+B*nb.y)*im*1.15);
    if(road&&dist<60.){ vec2 r=ripple(P.xz)*open_*smoothstep(60.,18.,dist); vec3 w=vec3(r.x,0.,r.y)*mix(.05,.34,pud); n=normalize(n+w); nr=normalize(nr+w); }
#endif
    if(M==39){ // 道の白い線: すりへって、下のアスファルトが見える
      float wr=smoothstep(.18,.62,a.a+vnoise(P.xz*3.1)*.55+C.a*.45-.35); vec3 w=C.rgb*.62*(.75+.25*vnoise(P.xz*9.));
#ifndef LITE
      alb=mix(alb/max(C.rgb,vec3(.05))*.6,w,wr*.92); 
#else
      alb=w*.7;
#endif
    }
  } else if(M==32){ alb=C.rgb*C.rgb; rough=mix(.10,.75,C.a); float d=vnoise(P.xz*1.7+P.y*2.3); alb*=.86+.22*d; rough=clamp(rough+.1*d,.05,1.); }
  else if(M==35){ em=C.rgb*C.rgb*LQ(C.a); spec=false; }
  else if(M==36){ vec4 s=texture(uSign,UV); em=s.rgb*LQ(C.a);
#ifndef LITE
    if(C.b<.998){ vec2 px=UV*uSGN; float w=max(fwidth(px.x),fwidth(px.y)); if(w<.5){ vec2 g=abs(fract(px)-.5)*2.; em*=mix(1.,.25+1.9*smoothstep(1.,.3,length(g)),1.-smoothstep(.15,.5,w)); } }
#endif
    alb=vec3(.03); rough=.12; f0=.05; }
  else if(M==37){ alb=texture(uSign,UV).rgb*C.rgb; rough=.5; }
  else if(M==40){ // 遠くのビル
    if(N.y<.5){ vec2 c=vec2(3.1,3.3),u=UV/c,i=floor(u),f=fract(u); vec2 w=fwidth(u); float k=smoothstep(.9,.35,max(w.x,w.y)); float s=C.a*61.; float h=hash12(i+s); float row=hash12(vec2(i.y,s+3.)); float on=step(h,.16+.34*step(.62,row));
      float in_=smoothstep(.14,.14+w.x,f.x)*smoothstep(.86,.86-w.x,f.x)*smoothstep(.28,.28+w.y,f.y)*smoothstep(.80,.80-w.y,f.y);
      vec3 lc=mix(vec3(1.,.74,.42),vec3(.72,.86,1.),step(.45,fract(h*17.))); em=lc*mix(.075,on*in_*(.5+1.5*fract(h*37.)),k); }
    alb=C.rgb*C.rgb*.7; E=max(E,vec3(.012,.014,.02)); spec=false; }
  else if(M==43){ // ダッシュ板とジャンプ台: 流れる矢印
    float t=(UV.y+abs(UV.x)*.8)*.8-uEye.w*2.4, s=fract(t), w=fwidth(t); float lit=smoothstep(0.,.05+w,s)*smoothstep(.58+w,.5,s);
    vec2 g=abs(fract(UV*22.)-.5)*2.; float dt=mix(1.,smoothstep(1.,.5,max(g.x,g.y))*1.5,smoothstep(.03,.005,fwidth(UV.x)));
    em=C.rgb*C.rgb*LQ(C.a)*(lit*dt+.03)*mix(1.,.5,smoothstep(.25,.9,w))*mix(.30,1.,smoothstep(4.,38.,dist)); alb=vec3(.02); rough=.16; road=true; wet=1.; pud=.4; }
  else if(M==33){ // 窓
#ifndef LITE
    vec3 dx=dFdx(P),dy=dFdy(P); vec2 tx=dFdx(UV),ty=dFdy(UV); vec3 p2=cross(dy,N),p1=cross(N,dx),T=normalize(p2*tx.x+p1*ty.x),B=vec3(0,1,0);
    float seed=fract(dot(floor(P/vec3(7.,3.,7.)),vec3(.137,.311,.713))+C.r*.61+C.a*3.1); float L=LQ(C.a);
    if(C.a>.001){ vec3 t=vec3(-dot(V,T),-V.y,dot(V,N)); em=room(UV,t,L*.62,C.rgb*C.rgb,seed); }
    // ガラスの水滴(1粒が1画素より小さくなる遠さでは消す。残すと白い点になる)
    float dr=vnoise(P.xy*61.+P.z*47.)*vnoise(vec2(P.x+P.z,P.y*.3)*23.); n=normalize(N+(vec3(vnoise(UV*.9+seed*9.),vnoise(UV*1.1+3.),0.)-.5)*.02+T*(dr-.25)*.05*(1.-smoothstep(.12,.45,(fwidth(P.y)+fwidth(P.x+P.z))*61.)));
    alb=vec3(.01); rough=.03; f0=.09;
#else
    em=C.rgb*C.rgb*LQ(C.a)*.34; alb=vec3(.02);
#endif
  } else if(M==38){ // 水の面
    alb=vec3(.010,.014,.018); rough=.02; f0=.025; road=true; wet=1.; pud=1.;
#ifndef LITE
    float t=uEye.w; vec2 q=P.xz; float fd=1.-smoothstep(15.,80.,dist)*.75;
    vec2 w=vec2(vnoise(q*1.7+vec2(t*.5,0.))-vnoise(q*1.7+vec2(.35+t*.5,0.)),vnoise(q*1.7+vec2(0.,t*.4)+9.)-vnoise(q*1.7+vec2(0.,.35+t*.4)+9.))*.16+vec2(vnoise(q*5.3-t*.9)-.5,vnoise(q*5.1+t*.8+30.)-.5)*.045;
    n=normalize(vec3((w*fd+ripple(q)*.30*fd),1.).xzy);
#endif
  } else if(M==42){ alb=vec3(.01); rough=.2; }
  else { alb=C.rgb*C.rgb; }
  // 光の向きに合わせて、でこぼこの明るさを変える
  float dl=length(Ld); vec3 ld=Ld/max(dl,1e-3);
#ifndef LITE
  if(LM.z<.5&&n!=N) E*=clamp((max(dot(ld,n),0.)+.25)/(max(dot(ld,N),0.)+.25),.25,2.2);
#endif
  float cs=1.;
  if(N.y>.5) for(int i=0;i<NB;i++){ vec3 d=P-uBike[i].xyz; if(dot(d,d)>5.||abs(d.y)>1.4) continue; float s=sin(uBike[i].w),c=cos(uBike[i].w); vec2 q=vec2(d.x*c-d.z*s,d.x*s+d.z*c); float h=uBikeH[i].x; cs*=1.-.72*exp(-q.x*q.x/(.045+h*.12)-q.y*q.y/(.55+h*.3))/(1.+h*2.5); }
  vec3 df=E*ao*cs+dyn(P,n,0.);
  col=alb*df+em;
#ifndef LITE
  if(rs) n=nr, rough=mix(max(rough,.30),rough,pud);
  float al=wide(n,rs?sqrt(rough*rough*rough*rough+.03*(1.-pud)):rough*rough);
  if(spec&&M!=40){
    float nv=clamp(dot(n,V),.02,1.), fr=f0+(max(1.-rough,f0)-f0)*pow(1.-nv,5.); vec3 r=reflect(-V,n), R; float ok=0.;
    if(road){ R=planar(P,n,V,max(rough,sqrt(wide(n,rough*rough))),ok); if(ok<.99) R=mix(probes(P,r,rough),R,ok); R*=gr; }
    else R=probes(P,r,max(rough,sqrt(al)));
    if(LM.z<.5) R*=mix(1.,smoothstep(0.,.02,lum(E)),.5);
    col+=R*fr*mix(1.,cs,.5)*(M==8?3.:1.);
    // 光の来る向きの、つや
    vec3 h=normalize(ld+V); float a=max(al,.03),nh=max(dot(n,h),0.),D=a*a/(PI*pow(nh*nh*(a*a-1.)+1.,2.));
    col+=E*min(D,14.)*fr*dl*dl*.35*(road?.35:1.);
    col+=dynSpec(P,n,V,al)*mix(.25,1.,wet);
  }
  vec4 F=fogAt(gl_FragCoord.xy*uRes.zw,dot(P-uEye.xyz,uCZ.xyz)); col=col*F.a+F.rgb;
  float fd=max(0.,dist-uFogP.y); if(fd>0.){ float T=exp(-fd*.0042*uMisc.w); col=mix(sky(vec3(0.,.12,1.))*.8,col,T); }
  O=vec4(enc(col),0.);
#else
  if(uMisc.x<1.5){ if(dot(uPlane.xyz,P)+uPlane.w<-.05) discard; }
  float T=exp(-dist*.0042*uMisc.w); vec3 a0,b0,a1,b1; grid(mix(uEye.xyz,P,.35),a0,b0); col=col*T+(a0+vec3(.02,.025,.04))*(1.-T);
  O=vec4(min(col,vec3(60.)),dist);
#endif
}`;

  // 店のガラス: 映り込みと水滴だけを重ねる
  const GLASS_FS = (g, o) => HEAD + `#define NPROBE ${o.nprobe}\n` + GRID(g) + OCC + FOG + PROBE + `
in vec3 P; in vec3 vN; flat in int M; in vec2 UV; in vec3 LM; in vec4 C; in vec3 g0; in vec3 g1;
layout(location=0) out vec4 O;
void main(){
  vec3 V=uEye.xyz-P; float dist=length(V); V/=dist; vec3 N=normalize(vN); if(dot(N,V)<0.) N=-N;
  vec3 n=normalize(N+(vec3(vnoise(UV*.8),vnoise(UV*.9+5.),vnoise(UV*.7+9.))-.5)*.012);
  float nv=clamp(dot(n,V),0.,1.), fr=.055+.9*pow(1.-nv,5.);
  vec3 R=probes(P,reflect(-V,n),.03);
  float dirt=smoothstep(.5,.9,fbm(UV*3.))*.05+smoothstep(.55,.0,UV.y-.12)*.05;
  vec4 F=fogAt(gl_FragCoord.xy*uRes.zw,dot(P-uEye.xyz,uCZ.xyz));
  O=vec4(enc(R*fr*F.a),fr*.6+dirt*.6);
}`;

  const FULL_VS = `#version 300 es
out vec2 uv; void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); uv=p; gl_Position=vec4(p*2.-1.,0.,1.); }`;
  const SKY_VS = HEAD + `out vec3 D; void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.; D=uCZ.xyz+uCX.xyz*p.x+uCY.xyz*p.y; gl_Position=vec4(p,1.,1.); }`;
  const SKY_FS = (lite) => HEAD + (lite ? "" : FOG) + `in vec3 D; layout(location=0) out vec4 O; void main(){ vec3 d=normalize(D); vec3 c=sky(d);
${lite ? "O=vec4(c,400.);" : "vec4 F=fogAt(gl_FragCoord.xy*uRes.zw,uFogP.y); c=c*F.a+F.rgb; O=vec4(enc(c),0.);"} }`;

  // 霧: カメラの前を 160×90×64 の升に分け、升ごとに届く光を足していく
  const FOG_FS = (g) => HEAD + GRID(g) + OCC + `
in vec2 uv; layout(location=0) out vec4 O; const vec2 FT=vec2(8.,8.);
float zOf(float k){ return uFogP.x*pow(uFogP.y/uFogP.x,k/uFogP.z); }
void main(){
  vec2 q=uv*FT; vec2 t=floor(q); vec2 s=fract(q)*2.-1.; float K=t.x+t.y*FT.x;
  vec3 dir=uCZ.xyz+uCX.xyz*s.x+uCY.xyz*s.y; float len=length(dir); vec3 rd=dir/len;
  vec3 L=vec3(0); float T=1.;
  // 手前から K 番目までを足す(升の光は、なめらかなので粗い刻みでよい)
  int n=int(K)+1; float z0=0.;
  int st=max(1,n/14);
  for(int i=0;i<n;i+=st){ float z1=zOf(float(min(i+st,n))), zm=(z0+z1)*.5, dz=(z1-z0)*len; vec3 p=uEye.xyz+dir*zm;
    vec3 a,b; grid(p,a,b);
    float lo=exp(-max(p.y,0.)*.16), m=.7+.9*vnoise(p.xz*.12+uEye.w*.13)*lo; float d=.0038*uMisc.w*(m+.8*lo*smoothstep(55.,85.,p.z)*smoothstep(190.,150.,p.z));
    vec3 in_=a*(1.+.42*dot(b,rd))+vec3(.012,.016,.026)+uMisc.y*vec3(.4,.5,.8);
    for(int j=0;j<NL;j++){ vec4 l=uLP[j]; if(l.w<=0.) continue; vec3 e=l.xyz-p; float r2=dot(e,e); if(r2>l.w*l.w) continue; float at=1.-r2/(l.w*l.w); float c=1.; if(uLC[j].w>0.) c=smoothstep(uLD[j].w,uLC[j].w,dot(-normalize(e),uLD[j].xyz)); in_+=uLC[j].rgb*at*at*c/(r2+1.)*.12; }
    float tr=exp(-d*dz); L+=T*(1.-tr)*in_; T*=tr; z0=z1; }
  O=vec4(L,T);
}`;

  // ---- 絵の仕上げ ----
  // 映り込みを、ぬれた道らしく縦に長くにじませる
  const BLUR_FS = `#version 300 es
precision highp float; in vec2 uv; uniform sampler2D uT; uniform vec2 uD; uniform float uL; out vec4 O;
void main(){ vec4 s=vec4(0); float w=0.; for(int i=-8;i<=8;i++){ float x=float(i)/8.*2.4,g=exp(-.5*x*x); vec2 q=uv+uD*x; if(q.y<0.||q.y>1.) g*=.3; vec4 c=textureLod(uT,clamp(q,.001,.999),uL); c.rgb=min(c.rgb,vec3(24.)); s+=c*g; w+=g; } O=s/w; }`;
  // にじみ: 縮める / 広げる
  const DOWN_FS = `#version 300 es
precision highp float; in vec2 uv; uniform sampler2D uT; uniform vec4 uP; out vec4 O; // uP.xy: 1画素 / z: 1 なら最初(たたんだ色を戻す)
vec3 dec(vec3 c){ return c/max(1.-max(c.r,max(c.g,c.b)),.012); }
vec3 S(vec2 o){ vec3 c=textureLod(uT,uv+o*uP.xy,0.).rgb; if(uP.z>.5){ c=min(dec(c),vec3(40.)); } return c; }
void main(){ vec3 a=S(vec2(-2,2)),b=S(vec2(0,2)),c=S(vec2(2,2)),d=S(vec2(-2,0)),e=S(vec2(0)),f=S(vec2(2,0)),g=S(vec2(-2,-2)),h=S(vec2(0,-2)),i=S(vec2(2,-2)),j=S(vec2(-1,1)),k=S(vec2(1,1)),l=S(vec2(-1,-1)),m=S(vec2(1,-1));
  O=vec4(e*.125+(a+c+g+i)*.03125+(b+d+f+h)*.0625+(j+k+l+m)*.125,1.); }`;
  const UP_FS = `#version 300 es
precision highp float; in vec2 uv; uniform sampler2D uT; uniform vec4 uP; out vec4 O;
void main(){ vec3 s=vec3(0); for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ float w=(i==0?2.:1.)*(j==0?2.:1.); s+=textureLod(uT,uv+vec2(i,j)*uP.xy,0.).rgb*w; } O=vec4(s/16.*uP.w,1.); }`;
  // 仕上げ: 動きのぶれ・にじみ・色づくり・レンズの水滴・粒
  const POST_FS = HEAD + OCC + FOG + `
in vec2 uv; uniform sampler2D uT,uBl,uDp,uEx; uniform mat4 uPrev; uniform mat4 uInv; uniform vec4 uQ; // x: ぶれの長さ y: レンズの水滴 z: 色ずれ w: 画面の暗さ
uniform float uUp; uniform vec4 uQ2; // x: 露出 y: ふちの集中線 z: 全体の白さ w: 彩度
layout(location=0) out vec4 O;
vec3 dec(vec3 c){ return c/max(1.-max(c.r,max(c.g,c.b)),.012); }
vec3 aces(vec3 v){ v=vec3(dot(v,vec3(.59719,.35458,.04823)),dot(v,vec3(.076,.90834,.01566)),dot(v,vec3(.0284,.13383,.83777))); vec3 a=v*(v+.0245786)-.000090537,b=v*(.983729*v+.4329510)+.238081; v=a/b; return clamp(vec3(dot(v,vec3(1.60475,-.53108,-.07367)),dot(v,vec3(-.10208,1.10813,-.00605)),dot(v,vec3(-.00327,-.07276,1.07602))),0.,1.); }
// レンズについた雨つぶ: 粒の中では景色がさかさに縮んで見える
vec3 drops(vec2 u,float am){ vec3 r=vec3(0); float as=uRes.x*uRes.w;
  for(int k=0;k<2;k++){ float s=k==0?7.:13.; vec2 q=vec2(u.x*as,u.y)*s; float t=uEye.w*(k==0?.10:.06); q.y+=t*.6; vec2 i=floor(q),f=fract(q)-.5; vec2 h=hash22(i+float(k)*37.); float life=fract(h.x+t*(.5+h.y)); vec2 c=(h-.5)*.6; float R=(.10+.20*h.y)*smoothstep(0.,.1,life)*smoothstep(1.,.5,life); if(hash12(i+9.)>am) continue; vec2 d=f-c; d.y*=.86; float l=length(d); if(l<R){ float e=l/R; r=vec3(-d*(1.6+e*e*2.2)/s*vec2(1./as,1.)*2.2,smoothstep(1.,.8,e)); } }
  return r; }
vec3 farRain(vec3 d,float D){
  vec3 s=vec3(0); float az=atan(d.x,d.z), el=d.y/max(length(d.xz),.2), zc=max(dot(d,uCZ.xyz),.2);
  for(int i=0;i<3;i++){
    float R=i==0?13.:i==1?27.:58.; if(D<R) break;
    float y=el*R+uEye.y; if(occH(uEye.xz+normalize(d.xz+1e-5)*R)>y+.3) continue; // 屋根の下には降らない
    float K=i==0?9.:i==1?6.:3.6, u=(az*R+y*.09)*K, iu=floor(u), h=hash12(vec2(iu,float(i)*13.+1.)), L=i==0?.75:i==1?1.0:1.5;
    float v=(y+uEye.w*(8.2+2.6*h))/L/2.2+h*57., iv=floor(v), fv=fract(v)*2.2, h2=hash12(vec2(iu*1.7,iv+float(i)*31.)); if(h2<.45||fv>1.) continue;
    float px=K*R/(uRes.y*.75), w=max(.018*K*.5,px*.55), x=abs(fract(u)-.3-.4*h2);
    float a=smoothstep(w,0.,x)*min(1.,.012*K/px+.25)*smoothstep(0.,.3,fv)*smoothstep(1.,.65,fv);
    vec4 f0=fogAt(uv,R*zc*.75), f1=fogAt(uv,R*zc*1.3); vec3 l=max(f1.rgb-f0.rgb,0.)/max(f0.a-f1.a,.004); s+=min(l,vec3(3.))*f0.a*a*(i==0?.55:i==1?.5:.42);
  }
  return s*uMisc.z;
}
// 小さく描いた絵を大きくするとき、にじませない(3次の補間+輪郭を少し立てる)。等倍なら、そのまま読む
vec4 big(vec2 u){
  if(uUp<.5) return texture(uT,u);
  vec2 p=u*uRes.xy, c=floor(p-.5)+.5, f=p-c, f2=f*f, f3=f2*f, w0=-.5*f3+f2-.5*f, w1=1.5*f3-2.5*f2+1., w3=.5*(f3-f2), w2=1.-w0-w1-w3, w12=w1+w2;
  vec2 t0=(c-1.)*uRes.zw, t3=(c+2.)*uRes.zw, t12=(c+w2/w12)*uRes.zw;
  vec4 m=texture(uT,t12), a=texture(uT,vec2(t12.x,t0.y)), b=texture(uT,vec2(t0.x,t12.y)), d=texture(uT,vec2(t3.x,t12.y)), e=texture(uT,vec2(t12.x,t3.y));
  float wa=w12.x*w0.y, wb=w0.x*w12.y, wm=w12.x*w12.y, wd=w3.x*w12.y, we=w12.x*w3.y;
  vec4 r=(a*wa+b*wb+m*wm+d*wd+e*we)/(wa+wb+wm+wd+we), lo=min(m,min(min(a,b),min(d,e))), hi=max(m,max(max(a,b),max(d,e)));
  r+=(r-(a+b+d+e)*.25)*.22; return clamp(r,lo,hi);
}
void main(){
  vec2 u=uv; vec3 dr=vec3(0); if(uQ.y>.01){ dr=drops(uv,uQ.y); u+=dr.xy; }
  vec4 c0=big(u); vec3 c=dec(c0.rgb); float m0=1.-texture(uT,u).a;
  float z=texture(uDp,u).r; vec4 wp=uInv*vec4(u*2.-1.,z*2.-1.,1.); vec4 pp=uPrev*vec4(wp.xyz/wp.w,1.); vec2 vel=(u-(pp.xy/pp.w*.5+.5))*uQ.x*m0; float vl=length(vel*uRes.xy); if(vl>42.) vel*=42./vl;
  // 動きのぶれと、レンズのふちの色ずれを、いっしょに計算する(別々に足すと、ぶれた所のふちに緑と桃色が残る)
  vec2 d=(u-.5)*dot(u-.5,u-.5)*uQ.z;
  if(vl>.8){
    int n=vl>14.?14:8; float fn=float(n), j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))+fract(uEye.w*7.)*3.7))-.5, k0=max(0.,1.-vl/5.); vec3 a=c*k0,w=vec3(k0); c*=1e-4; vec3 w2=vec3(1e-4);
    for(int i=0;i<n;i++){ float t=(float(i)+.5+j)/fn-.5, sg=(i&1)==0?1.:-1.; vec4 s=texture(uT,u+vel*t+d*sg); vec3 e=dec(s.rgb), q=vec3(1.+.7*sg,1.,1.-.7*sg)*((1.-s.a)*step(.5,m0)/(1.+.12*max(e.r,max(e.g,e.b)))); a+=e*q; w+=q; }
    c=(a+c)/(w+w2);
  } else if(uQ.z>0.){ c.r=mix(c.r,dec(texture(uT,u+d).rgb).r,.7); c.b=mix(c.b,dec(texture(uT,u-d).rgb).b,.7); }
  if(uMisc.z>.01){ vec3 dd=wp.xyz/wp.w-uEye.xyz; float D=length(dd); c+=farRain(dd/D,D); }
  vec3 b=texture(uBl,u).rgb; float ex=texture(uEx,vec2(.5)).r*uQ2.x;
  c=(c*.86+b*.17)*ex; if(dr.z>0.) c*=1.+.25*dr.z;
  c*=1.-.30*smoothstep(.45,1.05,length((uv-.5)*vec2(1.05,1.2)));
  c=mix(vec3(lum(c)),c,uQ2.w); c*=vec3(1.0,.985,1.03); c+=vec3(-.0012,.0006,.0026);
  c=aces(max(c,0.));
  c=mix(c,c*c*(3.-2.*c),.22);
  c=pow(c,vec3(1./2.2)); c+= (hash12(gl_FragCoord.xy+fract(uEye.w*7.)*113.)-.5)*(.018*(1.-lum(c))+1.2/255.);
  c=mix(c,vec3(1.),uQ2.z)*(1.-uQ.w); O=vec4(c,1.);
}`;
  // 明るさへの目の慣れ
  const EXPO_FS = `#version 300 es
precision highp float; in vec2 uv; uniform sampler2D uT; uniform vec2 uK; out vec4 O; void main(){ float s=0.,w=0.; for(int j=0;j<6;j++) for(int i=0;i<8;i++){ vec2 q=(vec2(i,j)+.5)/vec2(8.,6.); float g=1.-.6*length(q-.5); vec3 c=textureLod(uT,q,0.).rgb; s+=log(.004+dot(c,vec3(.3,.5,.2)))*g; w+=g; } float a=exp(s/w); O=vec4(clamp(uK.x*pow(.06/a,.42),.72,2.1),0,0,uK.y); }`;
  const DECODE_FS = `#version 300 es
precision highp float; in vec2 uv; uniform sampler2D uT; out vec4 O; void main(){ ivec2 p=ivec2(gl_FragCoord.xy); vec3 c=texelFetch(uT,p,0).rgb; O=vec4((exp2(c*log2(1025.))-1.)/64.,1.); }`;
  const OCTA_FS = `#version 300 es
precision highp float; in vec2 uv; uniform highp samplerCube uT; uniform float uL; out vec4 O; void main(){ vec2 q=uv*2.-1.; vec3 d=vec3(q.x,1.-abs(q.x)-abs(q.y),q.y); if(d.y<0.) d.xz=(1.-abs(d.zx))*vec2(d.x>=0.?1.:-1.,d.z>=0.?1.:-1.); vec3 c=textureLod(uT,normalize(d),uL).rgb; O=vec4(min(c,vec3(40.)),1.); }`;
  // 上から見た高さ(雨よけ)
  const TOP_VS = HEAD + `layout(location=0) in vec3 aP; layout(location=2) in uint aM; flat out int M; const vec4 OB=vec4(-190.,-200.,390.,390.); const vec2 OY=vec2(60.,-12.);
void main(){ M=int(aM); vec2 q=(aP.xz-OB.xy)/OB.zw*2.-1.; gl_Position=vec4(q,(aP.y-OY.x)/(OY.y-OY.x)*2.-1.,1.); }`;
  const TOP_FS = `#version 300 es
precision highp float; flat in int M; void main(){ if(M==42||M==34||M==35||M==36) discard; }`;

  // ---- 雨 ----
  const RAIN_VS = (g) => HEAD + GRID(g) + OCC + `
uniform vec4 uCam; uniform vec4 uBox; // 目の速さ(ぶれの長さに使う) / 箱の大きさと、層
out vec2 q; out vec3 c;
void main(){
  int id=gl_InstanceID; vec4 h=vec4(hash22(vec2(id,3.1+uBox.w)),hash22(vec2(id,71.7+uBox.w)));
  vec3 vel=vec3(1.1+.5*(h.w-.5),-8.6-2.2*h.w,.55+.5*(h.z-.5)); vec3 B=uBox.xyz;
  vec3 ctr=uEye.xyz+uCZ.xyz*B.z*.30; vec3 p=h.xyz*B+vel*uEye.w; p=ctr+mod(p-ctr+B*.5,B)-B*.5;
  vec3 rel=(vel-uCam.xyz)*uCam.w; vec3 a=p,b=p-rel; // ぶれて線に見える
  vec4 A=uVP*vec4(a,1.),Z=uVP*vec4(b,1.); vec2 k=vec2((gl_VertexID&1)*2-1,(gl_VertexID>>1)); q=k;
  float occ=step(occH(p.xz),p.y+.3);
  if(A.w<.15||Z.w<.15||occ<.5){ gl_Position=vec4(2.,2.,2.,1.); return; }
  vec2 sa=A.xy/A.w,sb=Z.xy/Z.w,d=(sb-sa)*uRes.xy; float l=length(d); vec2 nn=l>1e-3?vec2(-d.y,d.x)/l:vec2(1,0);
  vec4 o=k.y<.5?A:Z; float w=.0021*uRes.y/o.w, w2=max(w,.60); o.xy+=nn*w2*k.x*uRes.zw*2.*o.w; gl_Position=o;
  vec3 g0,g1; grid(p,g0,g1); vec3 rd=normalize(p-uEye.xyz); vec3 L=g0*(1.+1.05*max(dot(g1,rd),-.6))+vec3(.012,.015,.022)+uMisc.y*.6;
  for(int j=0;j<NL;j++){ vec4 e=uLP[j]; if(e.w<=0.) continue; vec3 v=e.xyz-p; float r2=dot(v,v); if(r2>e.w*e.w) continue; float at=1.-r2/(e.w*e.w),cc=1.; if(uLC[j].w>0.) cc=smoothstep(uLD[j].w,uLC[j].w,dot(-normalize(v),uLD[j].xyz)); L+=uLC[j].rgb*at*at*cc/(r2+1.)*.22; }
  float fd=smoothstep(.4,1.6,A.w)*smoothstep(B.z*.72,B.z*.35,distance(p,uEye.xyz)); c=L*1.25*uMisc.z*fd*(w/w2)*clamp(30./max(l,30.),.35,1.);
}`;
  // q は、ふちの画素では三角の外へはみ出した値になる(4つの点で描くため)。負の明るさにしない
  const RAIN_FS = HEAD + `in vec2 q; in vec3 c; layout(location=0) out vec4 O; void main(){ float a=max(1.-q.x*q.x,0.)*smoothstep(0.,.25,q.y)*smoothstep(1.,.6,q.y); O=vec4(enc(c*a),0.); }`;
  // しぶき: 雨が当たった所の小さな王冠
  const SPL_VS = (g) => HEAD + GRID(g) + OCC + `
out vec2 q; out vec3 c; flat out float sd; flat out float sr;
void main(){
  int id=gl_InstanceID; float per=.22+.12*hash12(vec2(id,5.)), t=uEye.w/per+hash12(vec2(id,9.))*7., n=floor(t), f=fract(t); vec2 h=hash22(vec2(id,n*1.37)), h2=hash22(vec2(id+77,n));
  float R=26.*sqrt(h.x)+.4, a=(h.y-.5)*2.5; vec2 fw=normalize(uCZ.xz); vec2 p=uEye.xz+vec2(fw.x*cos(a)-fw.y*sin(a),fw.x*sin(a)+fw.y*cos(a))*R; float y=occH(p)+.015;
  vec3 w=vec3(p.x,y,p.y); vec4 o=uVP*vec4(w,1.); vec2 k=vec2((gl_VertexID&1)*2-1,(gl_VertexID>>1)); q=vec2(k.x,k.y); sd=h2.x;
  float s=(.030+.045*h2.y)*(.35+.9*f); vec3 rt=normalize(uCX.xyz); w+=rt*k.x*s+vec3(0,1,0)*k.y*s*1.35; gl_Position=uVP*vec4(w,1.);
  if(o.w<.3||y>uEye.y+3.||y<-9.){ gl_Position=vec4(2.,2.,2.,1.); return; }
  vec3 g0,g1; grid(w+vec3(0,.4,0),g0,g1); vec3 rd=normalize(w-uEye.xyz); vec3 L=g0*(1.+.9*max(dot(g1,rd),-.6))+vec3(.012,.015,.022); L+=dyn_(w); c=L*(1.-f)*uMisc.z*.75; q.y=q.y*1.15; gl_Position.z-=2e-5*gl_Position.w; sd=f; sr=h2.x;
}`.replace("L+=dyn_(w);", "");
  const SPL_FS = HEAD + `in vec2 q; in vec3 c; flat in float sd; flat in float sr; layout(location=0) out vec4 O;
void main(){
  float r=length(vec2(q.x*.95,(q.y-.10)*3.2)), s=smoothstep(.15,.0,abs(r-.22-.6*sd))*.42*smoothstep(.5,.15,q.y); // 広がる輪
  for(int i=0;i<6;i++){ // 飛びちる粒。高さのちがう放物線
    float k=fract(sr*7.31+float(i)*.618),j=fract(sr*3.77+float(i)*.383),z=.06+.05*j; vec2 d=vec2((k*2.-1.)*(.10+.75*sd),.07+(1.1+2.2*j)*sd*(1.-sd*.9));
    s+=smoothstep(z,z*.25,length((q-d)*vec2(1.,.75)))*(.45+.55*j);
  }
  O=vec4(enc(c*s),0.);
}`;

  KT.glsl = { HEAD, GRID, OCC, FOG, DYN, PROBE, WORLD_VS, WORLD_FS, GLASS_FS, FULL_VS, SKY_VS, SKY_FS, FOG_FS, BLUR_FS, DOWN_FS, UP_FS, POST_FS, EXPO_FS, DECODE_FS, OCTA_FS, TOP_VS, TOP_FS, RAIN_VS, RAIN_FS, SPL_VS, SPL_FS };
})();
