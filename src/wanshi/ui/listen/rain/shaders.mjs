/* Real-time view of the original Blender authored geometry. No background image. */
export const geomVertex = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec3 qPosition;
layout(location=1) in vec3 qNormal;
layout(location=2) in vec3 qLight;
layout(location=3) in vec2 qUV;
layout(location=4) in uint qMat;
layout(location=5) in uint qRig;
uniform mat4 uViewProjection;
uniform mat4 uMovement[32];
uniform vec3 uBoundsMin, uBoundsMax;
out vec3 P,N,L;
out vec2 UV;
flat out uint M;
void main(){
  mat4 rig=uMovement[qRig];
  P=(rig*vec4(mix(uBoundsMin,uBoundsMax,qPosition),1.)).xyz;
  N=mat3(rig)*qNormal;
  L=qLight;UV=qUV;M=qMat;
  gl_Position=uViewProjection*vec4(P,1.);
}`;

const materialHeader = `#version 300 es
precision highp float;
precision highp int;
const float PI=3.14159265359;
const float EPS=.00001;
in vec3 P,N,L;
in vec2 UV;
flat in uint M;
uniform vec4 uLights[4];
uniform vec4 uRadiance[4];
uniform vec3 uEye;
out vec4 frag;
float sq(float k){return k*k;}
vec3 radiance(vec3 c){return (exp2(c*9.)-1.)*(1./64.);}
vec3 packColor(vec3 c){return clamp(log2(1.+64.*max(vec3(0),c))*(1./9.),0.,1.);}
float hm(vec2 p){return fract(sin(dot(p,vec2(23.9821,68.1153)))*93452.7);}
float grain(vec2 p){
  vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hm(i),hm(i+vec2(1,0)),f.x),mix(hm(i+vec2(0,1)),hm(i+vec2(1)),f.x),f.y);
}
`;

export const opaqueFragment=materialHeader+`
vec3 dampDistance(vec3 l){
  // Thin air above the cool ground, in the actual world coordinates. No
  // screen-position wash or painted horizon, so touch keeps correct depth.
  float elevation=(P.z+.53)/.29;
  float density=exp(-elevation*elevation)*smoothstep(.42,1.90,P.y);
  float opticalDistance=length(uEye-P);
  float veil=(1.-exp(-opticalDistance*.60))*density*.57;
  return mix(l,vec3(.050,.064,.052),veil);
}
void main(){
  vec3 v=normalize(uEye-P);
  vec3 n=normalize(N);
  n=dot(v,n)<0.?-n:n;
  vec3 base=radiance(L);
  if(M==7u || M==0u){frag=vec4(packColor(dampDistance(base)),1.);return;}
  vec3 normalNoise=vec3(grain(UV*151.37),grain(UV*147.31+8.1),grain(UV*157.6+11.7))-.5;
  float textureScale=M==1u?.13:(M==2u?.033:(M==3u?.051:.019));
  vec3 nn=normalize(n+textureScale*normalNoise);
  float nv=max(.001,dot(nn,v));
  float r=(M==1u?.39:(M==2u?.58:(M==3u?.44:.57)))+.05*normalNoise.x;
  float baseF=M==3u?.028:(M==2u?.013:.023);
  vec3 reflected=vec3(0.);
  for(int i=0;i<3;i++){
    vec3 delta=uLights[i].xyz-P;
    float d2=max(.0001,dot(delta,delta));
    vec3 ld=delta*inversesqrt(d2);
    float nl=max(0.,dot(nn,ld));
    vec3 h=normalize(ld+v);
    float nh=max(0.,dot(nn,h));
    float a2=sq(sq(r))+sq(.23*uLights[i].w)*.30/d2;
    float d=a2/(PI*sq(1.+(a2-1.)*nh*nh));
    float k=sq(r+1.)*.125;
    float g=(nl/(nl*(1.-k)+k))*(nv/(nv*(1.-k)+k));
    float f=baseF+(1.-baseF)*pow(1.-max(0.,dot(h,v)),5.);
    float flux=min(14.,uRadiance[i].w/(8.2*d2));
    reflected+=uRadiance[i].rgb*(flux*g*d*f/(4.*max(.13,nv)));
  }
  base*=1.+textureScale*1.2*(normalNoise.x+.26*normalNoise.z);
  frag=vec4(packColor(dampDistance(base+reflected)),1.);
}`;

export const glassFragment=materialHeader+`
uniform sampler2D uOpaqueColor;
uniform vec2 uSize;
uniform vec3 uRight,uUp;
uniform float uFieldScale;
void main(){
  vec3 v=normalize(uEye-P), n=normalize(N);
  if(dot(v,n)<0.)n=-n;
  float cosO=clamp(dot(v,n),EPS,1.);
  vec3 d=refract(-v,n,1./1.333);
  float diameter=radiance(L).x/33.;
  // Genuine view-dependent optical displacement at the actual modeled bead.
  vec3 bend=d+v;
  vec2 off=vec2(dot(bend,uRight),dot(bend,uUp))*.54*diameter*uFieldScale/max(.03,length(uEye-P.xyz));
  vec2 xy=gl_FragCoord.xy/uSize;
  vec3 through=radiance(texture(uOpaqueColor,clamp(xy+off,vec2(.001),vec2(.999))).rgb);
  vec3 reflection=vec3(.027,.034,.028);
  vec3 refl=reflect(-v,n);
  for(int i=0;i<3;i++){
    vec3 delta=uLights[i].xyz-P;
    float d2=max(.001,dot(delta,delta));
    vec3 ld=delta*inversesqrt(d2);
    float a=uLights[i].w*.42;
    float tanSpread=a*inversesqrt(d2);
    float side=dot(refl,ld);
    float outer=inversesqrt(1.+sq(tanSpread*1.22+.042));
    float inner=inversesqrt(1.+sq(tanSpread*.68));
    float mark=smoothstep(outer,inner,side);
    float energy=min(59.0,uRadiance[i].w/(4.6*sq(a)));
    reflection+=uRadiance[i].rgb*(mark*.71+.22*pow(max(0.,side),24.))*energy;
  }
  const float f0=.020373;float fr=f0+(1.-f0)*pow(1.-cosO,5.);
  frag=vec4(packColor(through*(1.-fr)*vec3(.988,.993,.984)+reflection*fr),1.);
}`;

export const scopeVertex=`#version 300 es
precision highp float;
out vec2 st;
void main(){
  vec2 nd=vec2((gl_VertexID==1)?3.:-1.,(gl_VertexID==2)?3.:-1.);
  st=nd*.5+.5;gl_Position=vec4(nd,0,1);
}`;

export const scopeFragment=`#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler2D uScene,uDepth;
uniform sampler3D uAgx;
uniform vec2 uSize;
uniform float uFocus,uBlur,uNear,uFar,uLutSize,uBlurLimit;
in vec2 st;
out vec4 frag;
float linearZ(vec2 a){float z=texture(uDepth,a).x;return uNear*uFar/max(.0001,uFar-z*(uFar-uNear));}
vec3 unpackL(vec3 c){return (exp2(c*9.)-1.)*(1./64.);}
float aper(float z){return clamp(uBlur*(z-uFocus)/max(.025,z),-uBlurLimit,uBlurLimit);}
const int TAP=11;
void main(){
  float z=linearZ(st);
  float coc=z>=uFar*.98?0.:aper(z), rad=abs(coc);
  vec3 li=unpackL(texture(uScene,st).rgb);
  if(rad>.69){
    vec3 sum=li*1.18;
    float weights=1.18;
    for(int j=0;j<TAP;j++){
      float t=(float(j)+.51)/float(TAP);
      float spiral=float(j)*2.3999632297;
      vec2 off=vec2(cos(spiral),sin(spiral))*sqrt(t);
      vec2 q=clamp(st+off*rad/uSize,vec2(.001),vec2(.999));
      float sz=linearZ(q), cr=aper(sz);
      // Separate foreground and background depth without bleeding sharp
      // botanical silhouettes into a simple blur of the entire image.
      float compatible=1.-.91*smoothstep(.009,.049,z-sz)*(1.-smoothstep(1.1,4.2,abs(cr)));
      float ratio=abs(cr)/(rad+.001);
      if(sz>=uFar*.98)ratio=1.;
      float bokeh=compatible*smoothstep(sqrt(t)*.64-.35,sqrt(t)*.91+.13,ratio);
      bokeh*=.42+.58*(1.-t);
      sum+=unpackL(texture(uScene,q).rgb)*bokeh;
      weights+=bokeh;
    }
    li=sum/weights;
  } else{
    // Smooth only a high-depth edge, not veining or detail in the focused leaf.
    vec2 dx=vec2(.76/uSize.x,0),dy=vec2(0,.76/uSize.y);
    vec2 pp=st+dx,pm=st-dx,rp=st+dy,rm=st-dy;
    float x=abs(linearZ(pp)-linearZ(pm)),y=abs(linearZ(rp)-linearZ(rm));
    if(max(x,y)>.055){
      vec2 off=x>y?dx:dy;
      vec3 edge=(unpackL(texture(uScene,st-off).rgb)+unpackL(texture(uScene,st+off).rgb))*.5;
      li=mix(li,edge,.29);
    }
  }
  vec3 p=clamp(log2(1.+64.*max(vec3(0),li))*(1./9.),0.,1.);
  vec3 screen=texture(uAgx,(p*(uLutSize-1.)+.5)/uLutSize).rgb;
  frag=vec4(screen,1.);
}`;

export const farBlurFragment=`#version 300 es
precision highp float;
uniform sampler2D uColor;
uniform vec2 uStep;
uniform float uAir;
in vec2 st;
out vec4 frag;
vec3 unlit(vec2 p){return (exp2(texture(uColor,clamp(p,vec2(.0),vec2(1.))).rgb*9.)-1.)*(1./64.);}
void main(){
 vec3 col=.227027027*unlit(st);
 col+=.316216216*(unlit(st+uStep*1.38461538)+unlit(st-uStep*1.38461538));
 col+=.070270270*(unlit(st+uStep*3.23076923)+unlit(st-uStep*3.23076923));
 // Veiling illumination changes the perceived distance, not the source color.
 col=mix(col,vec3(.047,.062,.050),uAir);
 frag=vec4(clamp(log2(1.+64.*max(vec3(0),col))*(1./9.),0.,1.),1.);
}`;
